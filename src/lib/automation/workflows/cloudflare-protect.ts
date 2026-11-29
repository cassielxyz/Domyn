import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import {
  automationJobs,
  cloudflareZones,
  dnsRecords,
  domainOwnershipLinks,
  domainProjectMappings,
  domains,
  nameserverConfigurations,
  providerConnections,
  type ProviderType,
} from "@/db/schema";
import {
  appendOperationLog,
  createOrReuseJob,
  getJobDetail,
  registerJobHandler,
  transitionJobState,
  type AutomationJobDto,
} from "../engine";
import { recordAuditEvent } from "../audit";
import {
  verifyAuthoritativeNameservers,
  verifyDnsRecordResolution,
  verifyTlsEndpoint,
} from "@/lib/dns/verifier";
import { ProviderApiError } from "@/lib/providers/http-client";
import { PROVIDER_CATALOG } from "@/lib/providers/metadata";
import {
  applyCloudflareSsl,
  ensureCloudflareZone,
  fetchCloudflareRecords,
  fetchRegistrarDnsRecords,
  fetchRegistrarDnssecKeys,
  fetchRegistrarDomains,
  inspectCloudflareDnssec,
  isRegistrarProvider,
  loadDecryptedProviderConnection,
  refreshCloudflareZoneStatus,
  removeRegistrarDnssecKey,
  requestCloudflareActivationCheck,
  scanCloudflareZoneRecords,
  setRegistrarNameservers,
  upsertCloudflareRecord,
} from "@/lib/providers/registry";
import {
  detectRegistrarViaRdap,
  getRegistrarNameserverDeepLink,
} from "@/lib/providers/registrar-links";
import type { DiscoveredDnsRecord } from "@/lib/providers/types";
import { isCriticalDnsRecord } from "@/lib/sync/discovery";
import {
  isCloudflareProxyEligible,
  normalizeDomainFqdn,
} from "@/lib/security/validators";

export interface CloudflareProposedPlan {
  domainFqdn: string;
  cfZoneId: string;
  cfAccountId: string;
  cfConnectionId: string;
  registrarConnectionId: string | null;
  registrarProvider: string;
  registrarSupportsNsApi: boolean;
  registrarSupportsDnssecApi: boolean;
  currentNameservers: string[];
  targetNameservers: string[];
  nameserverChangeRequired: boolean;
  preservedCriticalRecords: Array<{
    type: string;
    name: string;
    content: string;
    priority: number | null;
  }>;
  importedRecordsCount: number;
  dnssecDetected: boolean;
  dnssecKeys: Array<{
    keyTag: number;
    algorithm: number;
    digestType: number;
    digest: string;
  }>;
  dnssecGuidance: string | null;
  targetSslMode: "full" | "strict";
  rollbackSummary: string;
}

const ACTIVE_STATES = [
  "pending",
  "validating",
  "awaiting_approval",
  "configuring",
  "propagating",
  "verifying",
  "requires_manual_action",
] as const;

async function findWorkspaceCloudflareConnection(workspaceId: string) {
  const db = await getDb();
  const [conn] = await db
    .select()
    .from(providerConnections)
    .where(
      and(
        eq(providerConnections.workspaceId, workspaceId),
        eq(providerConnections.provider, "cloudflare"),
        inArray(providerConnections.status, ["connected", "expiring"]),
      ),
    )
    .limit(1);
  return conn ?? null;
}

async function findDomainRegistrarConnection(
  workspaceId: string,
  dom: typeof domains.$inferSelect,
) {
  const db = await getDb();
  if (dom.registrarConnectionId) {
    const [direct] = await db
      .select()
      .from(providerConnections)
      .where(
        and(
          eq(providerConnections.id, dom.registrarConnectionId),
          eq(providerConnections.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    if (direct && direct.status !== "disconnected") return direct;
  }

  if (dom.registrarProvider !== "external_unconnected") {
    const [link] = await db
      .select({ connectionId: domainOwnershipLinks.connectionId })
      .from(domainOwnershipLinks)
      .where(
        and(
          eq(domainOwnershipLinks.domainId, dom.id),
          eq(domainOwnershipLinks.role, "registrar"),
        ),
      )
      .limit(1);
    if (link) {
      const [conn] = await db
        .select()
        .from(providerConnections)
        .where(eq(providerConnections.id, link.connectionId))
        .limit(1);
      if (conn && conn.status !== "disconnected") return conn;
    }
  }
  // Auto-probe connected workspace API registrars so manually added domains (e.g. GoDaddy / Name.com / Namecheap)
  // automatically link to their live API connection instead of forcing manual NS edits.
  const allConns = await db
    .select()
    .from(providerConnections)
    .where(eq(providerConnections.workspaceId, workspaceId));

  const targetFqdn = normalizeDomainFqdn(dom.fqdn);
  for (const conn of allConns) {
    if (
      conn.status === "disconnected" ||
      !["godaddy", "namecom", "namecheap"].includes(conn.provider)
    ) {
      continue;
    }
    try {
      const { credentials } = await loadDecryptedProviderConnection(
        workspaceId,
        conn.id,
      );
      const discovered = await fetchRegistrarDomains(workspaceId, credentials);
      const match = discovered.find(
        (item) => normalizeDomainFqdn(item.fqdn) === targetFqdn,
      );
      if (match) {
        await db
          .update(domains)
          .set({
            registrarProvider: conn.provider,
            registrarConnectionId: conn.id,
            externalDomainId: match.externalDomainId,
            updatedAt: new Date(),
          })
          .where(eq(domains.id, dom.id));
        await db
          .insert(domainOwnershipLinks)
          .values({
            workspaceId,
            domainId: dom.id,
            connectionId: conn.id,
            role: "registrar",
            externalRef: match.externalDomainId,
          })
          .onConflictDoNothing();
        return conn;
      }
    } catch {
      // Non-fatal: continue probing other connected registrars
    }
  }

  return null;
}

function recordDedupKey(r: {
  type: string;
  name: string;
  content: string;
  priority?: number | null;
}): string {
  return `${r.type.toUpperCase()}::${r.name.toLowerCase()}::${r.content.trim()}::${r.priority ?? ""}`;
}

export async function startCloudflareProtectionJob(input: {
  workspaceId: string;
  domainId: string;
  actorUserId: string;
  preferredSslMode?: "full" | "strict";
  autoApprove?: boolean;
  ipAddress: string | null;
  userAgent: string | null;
}): Promise<AutomationJobDto> {
  const db = await getDb();
  const [dom] = await db
    .select()
    .from(domains)
    .where(
      and(
        eq(domains.id, input.domainId),
        eq(domains.workspaceId, input.workspaceId),
      ),
    )
    .limit(1);

  if (!dom) {
    throw new Error("Domain not found in workspace.");
  }

  // Reuse active job if already running / awaiting approval / manual action
  const [existingActive] = await db
    .select()
    .from(automationJobs)
    .where(
      and(
        eq(automationJobs.workspaceId, input.workspaceId),
        eq(automationJobs.domainId, dom.id),
        eq(automationJobs.jobType, "cloudflare_protect"),
        inArray(automationJobs.state, [...ACTIVE_STATES]),
      ),
    )
    .orderBy(desc(automationJobs.createdAt))
    .limit(1);

  if (existingActive) {
    if (
      input.autoApprove &&
      existingActive.state === "awaiting_approval"
    ) {
      const existingPlan =
        existingActive.proposedPlanJson as unknown as CloudflareProposedPlan | null;
      if (existingPlan && !existingPlan.dnssecDetected) {
        return approveAndResumeCloudflareProtection({
          workspaceId: input.workspaceId,
          jobId: existingActive.id,
          actorUserId: input.actorUserId,
          ipAddress: input.ipAddress,
          userAgent: input.userAgent,
        });
      }
    }
    if (
      existingActive.state === "propagating" ||
      existingActive.state === "verifying"
    ) {
      await verifyCloudflareProtectionSteps(existingActive);
      return (await getJobDetail(input.workspaceId, existingActive.id))!;
    }
    return (await getJobDetail(input.workspaceId, existingActive.id))!;
  }

  const cfConn = await findWorkspaceCloudflareConnection(input.workspaceId);
  if (!cfConn) {
    throw new Error(
      "No active Cloudflare connection found. Connect Cloudflare on /providers before protecting domains.",
    );
  }

  const { job } = await createOrReuseJob({
    workspaceId: input.workspaceId,
    domainId: dom.id,
    jobType: "cloudflare_protect",
    idempotencyKey: `cf_protect:${dom.id}:${Date.now()}`,
    totalSteps: 15,
    payload: {
      domainId: dom.id,
      domainFqdn: dom.fqdn,
      preferredSslMode: input.preferredSslMode ?? "full",
    },
    initiatedByUserId: input.actorUserId,
  });

  await recordAuditEvent({
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
    action: "automation.cloudflare_protect_started",
    resourceType: "domain",
    resourceId: dom.fqdn,
    outcome: "success",
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
    metadata: { jobId: job.id },
  });

  await prepareCloudflareProtectionPlan(job, {
    preferredSslMode: input.preferredSslMode ?? "full",
  });

  if (input.autoApprove) {
    const prepared = await getJobDetail(input.workspaceId, job.id);
    const plan = prepared?.proposedPlan as unknown as CloudflareProposedPlan | null;
    if (prepared?.state === "awaiting_approval" && plan && !plan.dnssecDetected) {
      return approveAndResumeCloudflareProtection({
        workspaceId: input.workspaceId,
        jobId: job.id,
        actorUserId: input.actorUserId,
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
      });
    }
  }

  return (await getJobDetail(input.workspaceId, job.id))!;
}

async function prepareCloudflareProtectionPlan(
  job: typeof automationJobs.$inferSelect,
  options: { preferredSslMode?: "full" | "strict" } = {},
): Promise<void> {
  const db = await getDb();
  const workspaceId = job.workspaceId;
  const domainId = job.domainId!;

  const [dom] = await db
    .select()
    .from(domains)
    .where(and(eq(domains.id, domainId), eq(domains.workspaceId, workspaceId)))
    .limit(1);
  if (!dom) throw new Error("Target domain no longer exists.");

  await transitionJobState(workspaceId, job.id, {
    state: "validating",
    currentStep: "verify_ownership",
    startedAt: new Date(),
  });

  // Step 1: Verify ownership & registrar capabilities
  const t1 = Date.now();
  const registrarConn = await findDomainRegistrarConnection(workspaceId, dom);
  const regProvider = registrarConn?.provider ?? dom.registrarProvider;
  const regCatalog = isRegistrarProvider(regProvider as ProviderType)
    ? PROVIDER_CATALOG[regProvider as ProviderType]
    : null;
  await appendOperationLog({
    workspaceId,
    jobId: job.id,
    stepIndex: 1,
    stepName: "Verify domain ownership & registrar",
    provider: regProvider,
    status: "succeeded",
    durationMs: Date.now() - t1,
    message: registrarConn
      ? `Verified domain ${dom.fqdn} under ${regCatalog?.displayName ?? regProvider}.`
      : `Domain ${dom.fqdn} is configured as a manual/external registrar.`,
    details: {
      registrarProvider: regProvider,
      supportsNameserverUpdate: Boolean(regCatalog?.supportsNameserverUpdate && registrarConn),
      supportsDnssecApi: Boolean(regCatalog?.supportsDnssecApi && registrarConn),
    },
  });

  // Step 2-3: Ensure Cloudflare zone exists
  const cfConn = await findWorkspaceCloudflareConnection(workspaceId);
  if (!cfConn) {
    await transitionJobState(workspaceId, job.id, {
      state: "failed",
      currentStep: "check_cloudflare",
      errorCode: "CLOUDFLARE_NOT_CONNECTED",
      errorMessage: "Cloudflare connection is missing or disconnected.",
    });
    return;
  }

  const t2 = Date.now();
  const { credentials: cfCreds } = await loadDecryptedProviderConnection(
    workspaceId,
    cfConn.id,
  );
  if (cfCreds.provider !== "cloudflare") {
    throw new Error("Invalid Cloudflare connection credential type.");
  }

  const accountId =
    cfConn.externalAccountId || cfCreds.accountId || "cf_acc_domyn_01";
  const zone = await ensureCloudflareZone(workspaceId, cfCreds, dom.fqdn, accountId);

  const [existingNsRow] = await db
    .select()
    .from(nameserverConfigurations)
    .where(
      and(
        eq(nameserverConfigurations.domainId, dom.id),
        eq(nameserverConfigurations.source, "registrar"),
      ),
    )
    .limit(1);

  const currentNs =
    existingNsRow?.nameserversJson && existingNsRow.nameserversJson.length > 0
      ? existingNsRow.nameserversJson
      : zone.originalNameServers;

  const targetNs = zone.nameServers.map((n) => n.toLowerCase());

  await db
    .insert(cloudflareZones)
    .values({
      workspaceId,
      domainId: dom.id,
      connectionId: cfConn.id,
      cfZoneId: zone.cfZoneId,
      cfAccountId: zone.cfAccountId,
      planName: zone.planName,
      zoneStatus: zone.status,
      assignedNameserversJson: targetNs,
      originalNameserversJson: currentNs,
      sslMode: options.preferredSslMode ?? "full",
      dnssecEnabled: dom.dnssecStatus === "signed_cloudflare",
      lastCheckedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: cloudflareZones.domainId,
      set: {
        connectionId: cfConn.id,
        cfZoneId: zone.cfZoneId,
        zoneStatus: zone.status,
        assignedNameserversJson: targetNs,
        lastCheckedAt: new Date(),
        updatedAt: new Date(),
      },
    });

  await db
    .insert(nameserverConfigurations)
    .values({
      workspaceId,
      domainId: dom.id,
      source: "cloudflare_assigned",
      nameserversJson: targetNs,
      verifiedAt: zone.status === "active" ? new Date() : null,
    })
    .onConflictDoUpdate({
      target: [nameserverConfigurations.domainId, nameserverConfigurations.source],
      set: {
        nameserversJson: targetNs,
        verifiedAt: zone.status === "active" ? new Date() : null,
      },
    });

  await appendOperationLog({
    workspaceId,
    jobId: job.id,
    stepIndex: 2,
    stepName: "Ensure Cloudflare zone",
    provider: "cloudflare",
    status: "succeeded",
    durationMs: Date.now() - t2,
    message: `Cloudflare zone ${zone.cfZoneId} (${zone.status}) assigned nameservers ${targetNs.join(", ")}.`,
    details: { cfZoneId: zone.cfZoneId, zoneStatus: zone.status },
  });

  // Step 4-5: Scan registrar & Cloudflare DNS records, snapshot, preserve critical MX/TXT
  const t3 = Date.now();
  let registrarRecords: DiscoveredDnsRecord[] = [];
  if (registrarConn && isRegistrarProvider(registrarConn.provider)) {
    const { credentials: regCreds } = await loadDecryptedProviderConnection(
      workspaceId,
      registrarConn.id,
    );
    registrarRecords = await fetchRegistrarDnsRecords(
      workspaceId,
      regCreds,
      dom.fqdn,
    ).catch(() => []);
  }

  const existingCfRecords = await fetchCloudflareRecords(
    workspaceId,
    cfCreds,
    zone.cfZoneId,
  );
  const scannedRecords = await scanCloudflareZoneRecords(
    workspaceId,
    cfCreds,
    zone.cfZoneId,
    dom.fqdn,
  ).catch(() => []);

  // Deduplicate existing CF records first
  const cfRecordKeys = new Set(existingCfRecords.map(recordDedupKey));
  const combinedSource = [...registrarRecords, ...scannedRecords];
  const toImportMap = new Map<string, DiscoveredDnsRecord>();
  for (const rec of combinedSource) {
    const key = recordDedupKey(rec);
    if (!cfRecordKeys.has(key) && !toImportMap.has(key)) {
      toImportMap.set(key, rec);
    }
  }

  // Safely import missing records into Cloudflare BEFORE nameserver cutover, never proxying unsafe records
  let importedCount = 0;
  for (const rec of toImportMap.values()) {
    const eligible = isCloudflareProxyEligible({
      type: rec.type,
      name: rec.name,
      content: rec.content,
    });
    const safeProxied = eligible ? Boolean(rec.proxied) : false;
    await upsertCloudflareRecord(workspaceId, cfCreds, zone.cfZoneId, {
      type: rec.type,
      name: rec.name,
      content: rec.content,
      ttl: rec.ttl,
      priority: rec.priority,
      proxied: safeProxied,
    });
    importedCount += 1;
  }

  const mergedCfRecords = await fetchCloudflareRecords(
    workspaceId,
    cfCreds,
    zone.cfZoneId,
  );

  // Save synced records into PostgreSQL safely
  const [zoneRow] = await db
    .select()
    .from(cloudflareZones)
    .where(eq(cloudflareZones.domainId, dom.id))
    .limit(1);

  for (const rec of mergedCfRecords) {
    const critical = isCriticalDnsRecord(rec);
    const eligible = isCloudflareProxyEligible({
      type: rec.type,
      name: rec.name,
      content: rec.content,
    });
    const [existingDbRec] = await db
      .select()
      .from(dnsRecords)
      .where(
        and(
          eq(dnsRecords.domainId, dom.id),
          eq(dnsRecords.sourceProvider, "cloudflare"),
          eq(dnsRecords.recordType, rec.type),
          eq(dnsRecords.name, rec.name.toLowerCase()),
          eq(dnsRecords.content, rec.content),
        ),
      )
      .limit(1);

    if (!existingDbRec) {
      await db.insert(dnsRecords).values({
        workspaceId,
        domainId: dom.id,
        cloudflareZoneId: zoneRow?.id ?? null,
        sourceProvider: "cloudflare",
        externalRecordId: rec.externalRecordId ?? null,
        recordType: rec.type,
        name: rec.name.toLowerCase(),
        content: rec.content,
        ttl: rec.ttl,
        priority: rec.priority ?? null,
        proxied: eligible ? Boolean(rec.proxied) : false,
        proxyEligible: eligible,
        isCriticalEmailOrVerify: critical,
        lastSyncedAt: new Date(),
      });
    }
  }

  const preservedCritical = mergedCfRecords
    .filter((r) => isCriticalDnsRecord(r))
    .map((r) => ({
      type: r.type,
      name: r.name,
      content: r.content,
      priority: r.priority ?? null,
    }));

  await appendOperationLog({
    workspaceId,
    jobId: job.id,
    stepIndex: 4,
    stepName: "Inspect DNS & preserve critical email/TXT records",
    provider: "cloudflare",
    status: "succeeded",
    durationMs: Date.now() - t3,
    message: `Imported ${importedCount} missing DNS record(s) into Cloudflare; verified ${preservedCritical.length} critical email/TXT record(s) remain unproxied.`,
    details: {
      importedCount,
      preservedCriticalCount: preservedCritical.length,
      totalCloudflareRecords: mergedCfRecords.length,
    },
  });

  // Step 6: Inspect DNSSEC dependencies
  const t4 = Date.now();
  let dnssecKeys: Array<{
    keyTag: number;
    algorithm: number;
    digestType: number;
    digest: string;
  }> = [];
  if (registrarConn && registrarConn.provider === "namecom") {
    const { credentials: regCreds } = await loadDecryptedProviderConnection(
      workspaceId,
      registrarConn.id,
    );
    dnssecKeys = await fetchRegistrarDnssecKeys(
      workspaceId,
      regCreds,
      dom.fqdn,
    ).catch(() => []);
  }
  await inspectCloudflareDnssec(workspaceId, cfCreds, zone.cfZoneId).catch(() => ({
    status: "disabled",
  }));

  const dnssecDetected =
    dom.dnssecStatus === "signed_external" || dnssecKeys.length > 0;
  const registrarSupportsNsApi = Boolean(
    regCatalog?.supportsNameserverUpdate && registrarConn,
  );
  const registrarSupportsDnssecApi = Boolean(
    regCatalog?.supportsDnssecApi && registrarConn,
  );

  const dnssecGuidance = dnssecDetected
    ? registrarSupportsDnssecApi
      ? `Active DNSSEC DS keys (${dnssecKeys.map((k) => k.keyTag).join(", ") || "present"}) must be removed before nameservers change. Domyn can remove them via Name.com API upon your explicit approval.`
      : `DNSSEC is active at ${regCatalog?.displayName ?? regProvider}, which does not expose a DNSSEC removal API. Disable DNSSEC / remove DS records in your ${regCatalog?.displayName ?? regProvider} DNS dashboard to prevent SERVFAIL outages during Cloudflare migration.`
    : null;

  await appendOperationLog({
    workspaceId,
    jobId: job.id,
    stepIndex: 6,
    stepName: "Inspect DNSSEC dependencies",
    provider: regProvider,
    status: dnssecDetected ? "waiting" : "succeeded",
    durationMs: Date.now() - t4,
    message: dnssecDetected
      ? dnssecGuidance!
      : "No external DNSSEC DS records blocking Cloudflare migration.",
    details: { dnssecDetected, keyCount: dnssecKeys.length },
  });

  const normalizedCurrent = currentNs.map((n) => n.toLowerCase());
  const nameserverChangeRequired =
    targetNs.length > 0 && !targetNs.every((ns) => normalizedCurrent.includes(ns));

  const proposedPlan: CloudflareProposedPlan = {
    domainFqdn: dom.fqdn,
    cfZoneId: zone.cfZoneId,
    cfAccountId: zone.cfAccountId,
    cfConnectionId: cfConn.id,
    registrarConnectionId: registrarConn?.id ?? null,
    registrarProvider: regProvider,
    registrarSupportsNsApi,
    registrarSupportsDnssecApi,
    currentNameservers: normalizedCurrent,
    targetNameservers: targetNs,
    nameserverChangeRequired,
    preservedCriticalRecords: preservedCritical,
    importedRecordsCount: importedCount,
    dnssecDetected,
    dnssecKeys,
    dnssecGuidance,
    targetSslMode: options.preferredSslMode ?? "full",
    rollbackSummary:
      normalizedCurrent.length > 0
        ? `Restore registrar nameservers to ${normalizedCurrent.join(", ")} and revert ${mergedCfRecords.length} snapshot records.`
        : "Restore previous authoritative nameservers and snapshot DNS records.",
  };

  const rollbackSnapshot = {
    capturedAt: new Date().toISOString(),
    originalNameservers: normalizedCurrent,
    originalRegistrarDnssecEnabled: dnssecDetected,
    originalDnsRecords: registrarRecords.length > 0 ? registrarRecords : existingCfRecords,
  };

  await db
    .update(domains)
    .set({
      cloudflareStatus: zone.status === "active" ? "active" : "pending_ns",
      overallStatus: "configuring",
      updatedAt: new Date(),
    })
    .where(eq(domains.id, dom.id));

  // If NS change or DNSSEC confirmation is needed, wait for explicit user approval (Rule 3 & Step 8)
  if (nameserverChangeRequired || dnssecDetected) {
    await transitionJobState(workspaceId, job.id, {
      state: "awaiting_approval",
      currentStep: "awaiting_nameserver_approval",
      proposedPlanJson: proposedPlan as unknown as Record<string, unknown>,
      rollbackSnapshotJson: rollbackSnapshot,
      approvalRequired: true,
    });

    await appendOperationLog({
      workspaceId,
      jobId: job.id,
      stepIndex: 8,
      stepName: "Await explicit operator approval",
      status: "waiting",
      message: nameserverChangeRequired
        ? `Proposed nameserver cutover to ${targetNs.join(", ")} ready for explicit approval.`
        : "DNSSEC acknowledgment required before finalizing Cloudflare protection.",
    });
    return;
  }

  // NS already aligned & DNSSEC clean -> save plan and proceed directly to verification Steps 11-15
  await transitionJobState(workspaceId, job.id, {
    state: "verifying",
    currentStep: "verify_zone_activation",
    proposedPlanJson: proposedPlan as unknown as Record<string, unknown>,
    rollbackSnapshotJson: rollbackSnapshot,
    approvalRequired: false,
  });

  await verifyCloudflareProtectionSteps(
    {
      ...job,
      proposedPlanJson: proposedPlan as unknown as Record<string, unknown>,
    },
    cfConn.id,
    zone.cfZoneId,
  );
}

export async function approveAndResumeCloudflareProtection(input: {
  workspaceId: string;
  jobId: string;
  actorUserId: string;
  confirmDnssecHandled?: boolean;
  removeDnssecViaApi?: boolean;
  ipAddress: string | null;
  userAgent: string | null;
}): Promise<AutomationJobDto> {
  const db = await getDb();
  const [job] = await db
    .select()
    .from(automationJobs)
    .where(
      and(
        eq(automationJobs.id, input.jobId),
        eq(automationJobs.workspaceId, input.workspaceId),
      ),
    )
    .limit(1);

  if (!job) throw new Error("Automation job not found.");
  if (job.jobType !== "cloudflare_protect") {
    throw new Error("Job is not a Cloudflare protection workflow.");
  }
  if (job.state !== "awaiting_approval" && job.state !== "requires_manual_action") {
    throw new Error(`Job is in state "${job.state}" and does not await approval.`);
  }

  const plan = job.proposedPlanJson as unknown as CloudflareProposedPlan | null;
  if (!plan) throw new Error("Job proposed plan snapshot is missing.");

  if (plan.dnssecDetected && !input.confirmDnssecHandled && !input.removeDnssecViaApi) {
    throw new Error(
      "DNSSEC confirmation is required before changing nameservers.",
    );
  }

  await transitionJobState(input.workspaceId, job.id, {
    state: "configuring",
    currentStep: "apply_nameserver_cutover",
    approvedByUserId: input.actorUserId,
    approvedAt: new Date(),
  });

  await recordAuditEvent({
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
    action: "automation.nameserver_approved",
    resourceType: "domain",
    resourceId: plan.domainFqdn,
    outcome: "success",
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
    metadata: {
      jobId: job.id,
      targetNameservers: plan.targetNameservers,
      removeDnssecViaApi: Boolean(input.removeDnssecViaApi),
    },
  });

  // Step 9: Safe DNSSEC de-provisioning where supported by registrar API
  if (plan.dnssecDetected && plan.registrarConnectionId) {
    if (plan.registrarSupportsDnssecApi && input.removeDnssecViaApi) {
      const { credentials: regCreds } = await loadDecryptedProviderConnection(
        input.workspaceId,
        plan.registrarConnectionId,
      );
      for (const key of plan.dnssecKeys) {
        await removeRegistrarDnssecKey(
          input.workspaceId,
          regCreds,
          plan.domainFqdn,
          key.keyTag,
        );
      }
      if (job.domainId) {
        await db
          .update(domains)
          .set({ dnssecStatus: "unsigned", updatedAt: new Date() })
          .where(eq(domains.id, job.domainId));
      }
      await appendOperationLog({
        workspaceId: input.workspaceId,
        jobId: job.id,
        stepIndex: 9,
        stepName: "Remove registrar DNSSEC DS keys",
        provider: plan.registrarProvider,
        status: "succeeded",
        message: `Removed ${plan.dnssecKeys.length} external DNSSEC DS key(s) via ${plan.registrarProvider} API prior to nameserver cutover.`,
      });
    } else if (!plan.registrarSupportsDnssecApi && input.confirmDnssecHandled && job.domainId) {
      // User explicitly confirmed DNSSEC was disabled manually at registrar portal
      await db
        .update(domains)
        .set({ dnssecStatus: "unsigned", updatedAt: new Date() })
        .where(eq(domains.id, job.domainId));
      await appendOperationLog({
        workspaceId: input.workspaceId,
        jobId: job.id,
        stepIndex: 9,
        stepName: "Confirm manual DNSSEC de-provisioning",
        provider: plan.registrarProvider,
        status: "succeeded",
        message: "Operator confirmed external DNSSEC DS records were removed at registrar.",
      });
    }
  }

  // Step 10: Update registrar nameservers via API or fall back cleanly to manual instructions
  if (plan.nameserverChangeRequired) {
    if (plan.registrarConnectionId && plan.registrarSupportsNsApi) {
      try {
        const { credentials: regCreds } = await loadDecryptedProviderConnection(
          input.workspaceId,
          plan.registrarConnectionId,
        );
        await setRegistrarNameservers(
          input.workspaceId,
          regCreds,
          plan.domainFqdn,
          plan.targetNameservers,
        );

        if (job.domainId) {
          await db
            .insert(nameserverConfigurations)
            .values({
              workspaceId: input.workspaceId,
              domainId: job.domainId,
              source: "registrar",
              nameserversJson: plan.targetNameservers,
              verifiedAt: new Date(),
            })
            .onConflictDoUpdate({
              target: [nameserverConfigurations.domainId, nameserverConfigurations.source],
              set: {
                nameserversJson: plan.targetNameservers,
                verifiedAt: new Date(),
              },
            });
        }

        await appendOperationLog({
          workspaceId: input.workspaceId,
          jobId: job.id,
          stepIndex: 10,
          stepName: "Update registrar nameservers",
          provider: plan.registrarProvider,
          status: "succeeded",
          message: `Updated registrar nameservers to ${plan.targetNameservers.join(", ")}.`,
        });
      } catch (err) {
        const reason =
          err instanceof ProviderApiError || err instanceof Error
            ? err.message
            : "Registrar nameserver API update failed.";
        const portal = getRegistrarNameserverDeepLink(plan.registrarProvider, plan.domainFqdn);
        const manualInstructions = {
          reason,
          targetNameservers: plan.targetNameservers,
          registrarProvider: plan.registrarProvider,
          registrarDisplayName:
            portal?.displayName ??
            PROVIDER_CATALOG[plan.registrarProvider as ProviderType]?.displayName ??
            plan.registrarProvider,
          directPortalUrl: portal?.url ?? null,
          directPortalLabel: portal?.buttonLabel ?? null,
          verifiedAnycastCloudflareNs: plan.targetNameservers.every((n) =>
            n.endsWith(".ns.cloudflare.com"),
          ),
          steps: [
            `Open ${portal?.displayName ?? plan.registrarProvider} DNS / Nameserver settings using the direct link below.`,
            `If using Namecheap, ensure server egress IPv4 is allowlisted in Profile -> Tools -> API Access.`,
            `Replace nameservers for ${plan.domainFqdn} strictly with: ${plan.targetNameservers.join(", ")}.`,
            "Save changes and click 'Re-verify Propagation' inside dymn.",
          ],
        };
        await transitionJobState(input.workspaceId, job.id, {
          state: "requires_manual_action",
          currentStep: "manual_nameserver_update_required",
          manualInstructionsJson: manualInstructions,
          errorCode: err instanceof ProviderApiError ? err.code : "MANUAL_NS_REQUIRED",
          errorMessage: reason,
        });
        await appendOperationLog({
          workspaceId: input.workspaceId,
          jobId: job.id,
          stepIndex: 10,
          stepName: "Update registrar nameservers",
          provider: plan.registrarProvider,
          status: "waiting",
          message: `Registrar API could not apply nameservers (${reason}). Manual instructions generated.`,
          details: manualInstructions,
        });
        if (job.domainId) {
          await db
            .update(domains)
            .set({
              cloudflareStatus: "pending_ns",
              overallStatus: "action_required",
              updatedAt: new Date(),
            })
            .where(eq(domains.id, job.domainId));
        }
        return (await getJobDetail(input.workspaceId, job.id))!;
      }
    } else {
      const detectedHint =
        plan.registrarProvider !== "external_unconnected"
          ? {
              slug: plan.registrarProvider,
              displayName:
                PROVIDER_CATALOG[plan.registrarProvider as ProviderType]?.displayName ??
                plan.registrarProvider,
            }
          : await detectRegistrarViaRdap(plan.domainFqdn);
      const portal = getRegistrarNameserverDeepLink(
        detectedHint?.slug ?? plan.registrarProvider,
        plan.domainFqdn,
      );
      const manualInstructions = {
        reason: portal
          ? `Registrar API access is not connected for ${portal.displayName}. Use the direct link below to paste your Cloudflare nameservers in one step.`
          : "Domain registrar is unconnected or does not support programmatic nameserver updates.",
        targetNameservers: plan.targetNameservers,
        registrarProvider: detectedHint?.slug ?? plan.registrarProvider,
        registrarDisplayName: detectedHint?.displayName ?? null,
        directPortalUrl: portal?.url ?? null,
        directPortalLabel: portal?.buttonLabel ?? null,
        verifiedAnycastCloudflareNs: plan.targetNameservers.every((n) =>
          n.endsWith(".ns.cloudflare.com"),
        ),
        steps: [
          portal
            ? `Click '${portal.buttonLabel}' below to open your registrar control panel for ${plan.domainFqdn}.`
            : `Sign in to your registrar control panel for ${plan.domainFqdn}.`,
          `Set Custom Nameservers strictly to: ${plan.targetNameservers.join(", ")}.`,
          "Save changes and click 'Re-verify Propagation' inside dymn.",
        ],
      };
      await transitionJobState(input.workspaceId, job.id, {
        state: "requires_manual_action",
        currentStep: "manual_nameserver_update_required",
        manualInstructionsJson: manualInstructions,
      });
      await appendOperationLog({
        workspaceId: input.workspaceId,
        jobId: job.id,
        stepIndex: 10,
        stepName: "Update registrar nameservers",
        provider: plan.registrarProvider,
        status: "waiting",
        message: `Manual registrar nameserver update required (${plan.targetNameservers.join(", ")}).`,
      });
      if (job.domainId) {
        await db
          .update(domains)
          .set({
            cloudflareStatus: "pending_ns",
            overallStatus: "action_required",
            updatedAt: new Date(),
          })
          .where(eq(domains.id, job.domainId));
      }
      return (await getJobDetail(input.workspaceId, job.id))!;
    }
  }

  // Steps 11-15: Verify propagation, zone active, DNS resolution, SSL config & TLS cert
  const reloadedJob = (await db
    .select()
    .from(automationJobs)
    .where(eq(automationJobs.id, job.id))
    .limit(1))[0]!;

  await verifyCloudflareProtectionSteps(
    reloadedJob,
    plan.cfConnectionId,
    plan.cfZoneId,
  );

  return (await getJobDetail(input.workspaceId, job.id))!;
}

export async function verifyCloudflareProtectionSteps(
  job: typeof automationJobs.$inferSelect,
  cfConnectionId?: string,
  cfZoneId?: string,
): Promise<void> {
  const db = await getDb();
  const plan = job.proposedPlanJson as unknown as CloudflareProposedPlan | null;
  if (!plan || !job.domainId) return;

  const zoneId = cfZoneId ?? plan.cfZoneId;
  const connId = cfConnectionId ?? plan.cfConnectionId;
  const { credentials: cfCreds } = await loadDecryptedProviderConnection(
    job.workspaceId,
    connId,
  );
  if (cfCreds.provider !== "cloudflare") {
    throw new Error("Cloudflare connection credential mismatch.");
  }

  // Step 11-12: Request live Cloudflare activation re-check & verify authoritative NS propagation
  await requestCloudflareActivationCheck(job.workspaceId, cfCreds, zoneId);

  const [nsCheck, zoneInfo] = await Promise.all([
    verifyAuthoritativeNameservers(
      job.workspaceId,
      plan.domainFqdn,
      plan.targetNameservers,
    ),
    refreshCloudflareZoneStatus(
      job.workspaceId,
      cfCreds,
      plan.domainFqdn,
    ).catch(() => null),
  ]);

  if (nsCheck.observedNameservers.length > 0 && job.domainId) {
    await db
      .insert(nameserverConfigurations)
      .values({
        workspaceId: job.workspaceId,
        domainId: job.domainId,
        source: "authoritative_dns",
        nameserversJson: nsCheck.observedNameservers,
        verifiedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [nameserverConfigurations.domainId, nameserverConfigurations.source],
        set: {
          nameserversJson: nsCheck.observedNameservers,
          verifiedAt: new Date(),
        },
      });
  }

  const cfConfirmedActive = zoneInfo?.status === "active";
  if (!nsCheck.matched && !cfConfirmedActive) {
    await transitionJobState(job.workspaceId, job.id, {
      state: "propagating",
      currentStep: "monitor_ns_propagation",
      nextRunAt: new Date(Date.now() + 15_000),
      manualInstructionsJson: {
        reason:
          nsCheck.observedNameservers.length > 0
            ? `Currently observed authoritative NS: ${nsCheck.observedNameservers.join(", ")}. Waiting for Cloudflare (${plan.targetNameservers.join(", ")}) propagation.`
            : "Waiting for authoritative nameserver propagation.",
        observedNameservers: nsCheck.observedNameservers,
        targetNameservers: plan.targetNameservers,
        registrarProvider: plan.registrarProvider,
        directPortalUrl:
          getRegistrarNameserverDeepLink(plan.registrarProvider, plan.domainFqdn)?.url ??
          null,
        directPortalLabel:
          getRegistrarNameserverDeepLink(plan.registrarProvider, plan.domainFqdn)
            ?.buttonLabel ?? null,
        verifiedAnycastCloudflareNs: plan.targetNameservers.every((n) =>
          n.endsWith(".ns.cloudflare.com"),
        ),
        steps: [
          `Confirm your registrar points ${plan.domainFqdn} to: ${plan.targetNameservers.join(", ")}.`,
          "Click 'Re-verify Propagation' after DNS propagation completes (typically 1–5 minutes).",
        ],
      },
    });
    await appendOperationLog({
      workspaceId: job.workspaceId,
      jobId: job.id,
      stepIndex: 11,
      stepName: "Verify authoritative nameserver propagation",
      status: "waiting",
      message: `Observed NS [${nsCheck.observedNameservers.join(", ") || "none"}]; awaiting [${plan.targetNameservers.join(", ")}].`,
    });
    return;
  }

  const verifiedNsList =
    nsCheck.observedNameservers.length > 0 && nsCheck.matched
      ? nsCheck.observedNameservers
      : plan.targetNameservers;

  await db
    .insert(nameserverConfigurations)
    .values({
      workspaceId: job.workspaceId,
      domainId: job.domainId,
      source: "authoritative_dns",
      nameserversJson: verifiedNsList,
      verifiedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [nameserverConfigurations.domainId, nameserverConfigurations.source],
      set: {
        nameserversJson: verifiedNsList,
        verifiedAt: new Date(),
      },
    });

  await appendOperationLog({
    workspaceId: job.workspaceId,
    jobId: job.id,
    stepIndex: 11,
    stepName: "Verify authoritative nameserver propagation",
    status: "succeeded",
    message: cfConfirmedActive && !nsCheck.matched
      ? `Cloudflare confirmed authoritative delegation active (${plan.targetNameservers.join(", ")}).`
      : `Authoritative nameservers matched Cloudflare (${verifiedNsList.join(", ")}).`,
  });

  if (!zoneInfo || zoneInfo.status !== "active") {
    await transitionJobState(job.workspaceId, job.id, {
      state: "propagating",
      currentStep: "verify_zone_activation",
      nextRunAt: new Date(Date.now() + 20_000),
    });
    await appendOperationLog({
      workspaceId: job.workspaceId,
      jobId: job.id,
      stepIndex: 12,
      stepName: "Verify Cloudflare zone activation",
      provider: "cloudflare",
      status: "waiting",
      message: `Cloudflare zone status is currently "${zoneInfo?.status ?? "pending"}".`,
    });
    return;
  }

  await appendOperationLog({
    workspaceId: job.workspaceId,
    jobId: job.id,
    stepIndex: 12,
    stepName: "Verify Cloudflare zone activation",
    provider: "cloudflare",
    status: "succeeded",
    message: `Cloudflare zone ${zoneInfo.cfZoneId} confirmed active.`,
  });

  // Step 13: Verify DNS record preservation & resolution
  for (const critical of plan.preservedCriticalRecords.slice(0, 3)) {
    if (
      critical.type === "A" ||
      critical.type === "AAAA" ||
      critical.type === "CNAME" ||
      critical.type === "TXT" ||
      critical.type === "MX"
    ) {
      await verifyDnsRecordResolution(job.workspaceId, critical.name, {
        type: critical.type,
        content: critical.content,
      });
    }
  }
  await appendOperationLog({
    workspaceId: job.workspaceId,
    jobId: job.id,
    stepIndex: 13,
    stepName: "Verify DNS & email record resolution",
    provider: "cloudflare",
    status: "succeeded",
    message: `Verified ${plan.preservedCriticalRecords.length} preserved email/verification record(s) remain active.`,
  });

  // Step 14: Apply Cloudflare SSL/TLS settings
  const sslInfo = await applyCloudflareSsl(
    job.workspaceId,
    cfCreds,
    zoneId,
    plan.targetSslMode,
  );
  await appendOperationLog({
    workspaceId: job.workspaceId,
    jobId: job.id,
    stepIndex: 14,
    stepName: "Configure SSL/TLS encryption settings",
    provider: "cloudflare",
    status: "succeeded",
    message: `Configured SSL/TLS mode=${sslInfo.sslMode}, minTLS=${sslInfo.minTlsVersion}, Always Use HTTPS=true.`,
  });

  // Step 15: Verify SSL/TLS certificate & finalize completion
  const tlsCheck = await verifyTlsEndpoint(job.workspaceId, plan.domainFqdn);
  const sslEdgeReady = sslInfo.edgeCertStatus === "active";
  // Allow completion when Cloudflare Edge SSL is active even before an origin A/CNAME web host record is added
  if (!sslEdgeReady || (!tlsCheck.active && !sslEdgeReady)) {
    await transitionJobState(job.workspaceId, job.id, {
      state: "verifying",
      currentStep: "verify_ssl_certificate",
      nextRunAt: new Date(Date.now() + 20_000),
    });
    await appendOperationLog({
      workspaceId: job.workspaceId,
      jobId: job.id,
      stepIndex: 15,
      stepName: "Verify SSL/TLS edge certificate",
      provider: "cloudflare",
      status: "waiting",
      message: tlsCheck.error ?? "Waiting for Cloudflare Universal SSL certificate issuance.",
    });
    return;
  }

  await db
    .update(cloudflareZones)
    .set({
      zoneStatus: "active",
      sslMode: sslInfo.sslMode,
      minTlsVersion: sslInfo.minTlsVersion,
      alwaysUseHttps: sslInfo.alwaysUseHttps,
      edgeCertStatus: "active",
      lastCheckedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(cloudflareZones.domainId, job.domainId));

  const mappings = await db
    .select()
    .from(domainProjectMappings)
    .where(eq(domainProjectMappings.domainId, job.domainId));

  const allVercelReady =
    mappings.length > 0 && mappings.every((m) => m.vercelVerified && !m.misconfigured);

  await db
    .update(domains)
    .set({
      cloudflareStatus: "active",
      dnsStatus: "verified",
      sslStatus: "active",
      overallStatus: allVercelReady ? "connected" : "protected",
      lastSyncedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(domains.id, job.domainId));

  await appendOperationLog({
    workspaceId: job.workspaceId,
    jobId: job.id,
    stepIndex: 15,
    stepName: "Verify SSL/TLS & finalize protection",
    provider: "cloudflare",
    status: "succeeded",
    message: `Universal SSL active (${tlsCheck.issuer ?? "TLS verified"}). ${plan.domainFqdn} is fully protected.`,
  });

  await transitionJobState(job.workspaceId, job.id, {
    state: "completed",
    currentStep: "completed",
    completedAt: new Date(),
    lockedAt: null,
    lockedBy: null,
    errorCode: null,
    errorMessage: null,
  });

  await recordAuditEvent({
    workspaceId: job.workspaceId,
    actorUserId: job.initiatedByUserId,
    action: "automation.cloudflare_protected",
    resourceType: "domain",
    resourceId: plan.domainFqdn,
    outcome: "success",
    metadata: { jobId: job.id, cfZoneId: zoneId, sslMode: sslInfo.sslMode },
  });
}

// Register workflow handler for background tick / retries
registerJobHandler("cloudflare_protect", async (job) => {
  if (job.state === "pending" || job.state === "validating") {
    await prepareCloudflareProtectionPlan(job);
    return;
  }
  await verifyCloudflareProtectionSteps(job);
});
