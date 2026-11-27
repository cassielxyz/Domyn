import { and, asc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import {
  cloudflareZones,
  dnsRecords,
  domainProjectMappings,
  domains,
  providerConnections,
  subdomains,
  vercelProjects,
  vercelTeams,
} from "@/db/schema";
import {
  appendOperationLog,
  createOrReuseJob,
  registerJobHandler,
  transitionJobState,
} from "../engine";
import { recordAuditEvent } from "../audit";
import {
  verifyDnsRecordResolution,
  verifyTlsEndpoint,
} from "@/lib/dns/verifier";
import {
  attachVercelProjectDomain,
  detachVercelProjectDomain,
  fetchCloudflareRecords,
  fetchVercelDomainDnsConfig,
  inspectVercelAttachment,
  loadDecryptedProviderConnection,
  removeCloudflareRecord,
  upsertCloudflareRecord,
  verifyVercelAttachment,
} from "@/lib/providers/registry";
import { isCriticalDnsRecord } from "@/lib/sync/discovery";
import {
  isCloudflareProxyEligible,
  validateDnsRecordInput,
  validateSubdomainLabel,
} from "@/lib/security/validators";

export interface SubdomainListItem {
  id: string;
  domainId: string;
  rootDomainFqdn: string;
  cloudflareStatus: string;
  label: string;
  fqdn: string;
  targetType: "CNAME" | "A" | "AAAA";
  targetValue: string;
  proxied: boolean;
  vercelProjectId: string | null;
  vercelProjectName: string | null;
  teamName: string | null;
  vercelVerified: boolean;
  dnsVerified: boolean;
  sslStatus: "pending" | "active" | "error";
  status: "configuring" | "verifying" | "active" | "degraded" | "manual_required";
  createdAt: string;
  updatedAt: string;
}

const RESERVED_SUBDOMAIN_LABELS = new Set([
  "_vercel",
  "_acme-challenge",
  "_dmarc",
]);

export async function listWorkspaceSubdomains(
  workspaceId: string,
  filters: { domainId?: string; q?: string } = {},
): Promise<SubdomainListItem[]> {
  const db = await getDb();
  const conditions = [eq(subdomains.workspaceId, workspaceId)];
  if (filters.domainId) {
    conditions.push(eq(subdomains.domainId, filters.domainId));
  }

  const rows = await db
    .select({
      sub: subdomains,
      rootFqdn: domains.fqdn,
      cloudflareStatus: domains.cloudflareStatus,
      projectName: vercelProjects.name,
      teamName: vercelTeams.name,
    })
    .from(subdomains)
    .innerJoin(domains, eq(subdomains.domainId, domains.id))
    .leftJoin(vercelProjects, eq(subdomains.vercelProjectId, vercelProjects.id))
    .leftJoin(vercelTeams, eq(vercelProjects.vercelTeamId, vercelTeams.id))
    .where(and(...conditions))
    .orderBy(asc(subdomains.fqdn));

  const query = filters.q?.trim().toLowerCase() ?? "";

  return rows
    .filter((r) => (!query ? true : r.sub.fqdn.includes(query)))
    .map((r) => ({
      id: r.sub.id,
      domainId: r.sub.domainId,
      rootDomainFqdn: r.rootFqdn,
      cloudflareStatus: r.cloudflareStatus,
      label: r.sub.label,
      fqdn: r.sub.fqdn,
      targetType: r.sub.targetType,
      targetValue: r.sub.targetValue,
      proxied: r.sub.proxied,
      vercelProjectId: r.sub.vercelProjectId,
      vercelProjectName: r.projectName,
      teamName: r.teamName,
      vercelVerified: r.sub.vercelVerified,
      dnsVerified: r.sub.dnsVerified,
      sslStatus: r.sub.sslStatus,
      status: r.sub.status,
      createdAt: r.sub.createdAt.toISOString(),
      updatedAt: r.sub.updatedAt.toISOString(),
    }));
}

async function resolveCloudflareContext(workspaceId: string, domainId: string) {
  const db = await getDb();
  const [cfZone] = await db
    .select()
    .from(cloudflareZones)
    .where(eq(cloudflareZones.domainId, domainId))
    .limit(1);

  if (!cfZone) return null;

  const [cfConn] = cfZone.connectionId
    ? await db
        .select()
        .from(providerConnections)
        .where(eq(providerConnections.id, cfZone.connectionId))
        .limit(1)
    : await db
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

  if (!cfConn) return null;

  const { credentials } = await loadDecryptedProviderConnection(
    workspaceId,
    cfConn.id,
  );
  if (credentials.provider !== "cloudflare") return null;

  return { cfZone, cfCreds: credentials };
}

export async function createSubdomainWorkflow(input: {
  workspaceId: string;
  domainId: string;
  label: string;
  vercelProjectId?: string | null;
  targetType?: "CNAME" | "A" | "AAAA";
  targetValue?: string;
  proxied?: boolean;
  actorUserId: string;
  ipAddress: string | null;
  userAgent: string | null;
}): Promise<SubdomainListItem> {
  const db = await getDb();

  if (RESERVED_SUBDOMAIN_LABELS.has(input.label.trim().toLowerCase())) {
    throw new Error("That subdomain label is reserved for system verification.");
  }
  const cleanLabel = validateSubdomainLabel(input.label);

  const [rootDomain] = await db
    .select()
    .from(domains)
    .where(
      and(
        eq(domains.id, input.domainId),
        eq(domains.workspaceId, input.workspaceId),
      ),
    )
    .limit(1);
  if (!rootDomain) throw new Error("Root domain not found in workspace.");

  const fqdn = `${cleanLabel}.${rootDomain.fqdn}`;

  // 1. Prevent duplicate subdomain entries
  const [existingSub] = await db
    .select()
    .from(subdomains)
    .where(
      and(
        eq(subdomains.workspaceId, input.workspaceId),
        eq(subdomains.fqdn, fqdn),
      ),
    )
    .limit(1);
  if (existingSub) {
    throw new Error(`Duplicate subdomain: ${fqdn} already exists.`);
  }

  // 2. Prevent conflicting existing DNS records (A, AAAA, CNAME, MX, TXT, SRV, NS)
  const existingDns = await db
    .select()
    .from(dnsRecords)
    .where(and(eq(dnsRecords.domainId, rootDomain.id), eq(dnsRecords.name, fqdn)));
  const conflict = existingDns.find((r) =>
    ["A", "AAAA", "CNAME", "MX", "NS", "SRV"].includes(r.recordType.toUpperCase()),
  );
  if (conflict) {
    throw new Error(
      `Subdomain ${fqdn} conflicts with an existing ${conflict.recordType} DNS record (${conflict.content}).`,
    );
  }

  // Create audit job record
  const { job } = await createOrReuseJob({
    workspaceId: input.workspaceId,
    domainId: rootDomain.id,
    jobType: "subdomain_provision",
    idempotencyKey: `sub_create:${rootDomain.id}:${fqdn}:${Date.now()}`,
    totalSteps: 6,
    payload: { fqdn, vercelProjectId: input.vercelProjectId ?? null },
    initiatedByUserId: input.actorUserId,
  });

  await transitionJobState(input.workspaceId, job.id, {
    state: "configuring",
    currentStep: "resolve_target",
    startedAt: new Date(),
  });

  let resolvedType: "CNAME" | "A" | "AAAA" = input.targetType ?? "CNAME";
  let resolvedValue = input.targetValue?.trim() ?? "";
  let vercelProjectRow: typeof vercelProjects.$inferSelect | null = null;
  let externalTeamId: string | null = null;
  let vercelVerified = false;

  if (input.vercelProjectId) {
    const [projRow] = await db
      .select({
        project: vercelProjects,
        externalTeamId: vercelTeams.vercelTeamId,
      })
      .from(vercelProjects)
      .leftJoin(vercelTeams, eq(vercelProjects.vercelTeamId, vercelTeams.id))
      .where(
        and(
          eq(vercelProjects.id, input.vercelProjectId),
          eq(vercelProjects.workspaceId, input.workspaceId),
        ),
      )
      .limit(1);
    if (!projRow) throw new Error("Selected Vercel project not found.");

    vercelProjectRow = projRow.project;
    externalTeamId = projRow.externalTeamId;

    const { credentials: vcCreds } = await loadDecryptedProviderConnection(
      input.workspaceId,
      vercelProjectRow.connectionId,
    );
    if (vcCreds.provider !== "vercel") {
      throw new Error("Vercel credential mismatch.");
    }

    // Attach subdomain to selected Vercel project
    const attachment = await attachVercelProjectDomain(input.workspaceId, vcCreds, {
      projectId: vercelProjectRow.externalProjectId,
      domain: fqdn,
      teamId: externalTeamId,
    });

    const cfCtx = await resolveCloudflareContext(input.workspaceId, rootDomain.id);
    if (!attachment.verified && attachment.verification.length > 0 && cfCtx) {
      const challenge = attachment.verification.find(
        (v) => v.type.toUpperCase() === "TXT",
      );
      if (challenge) {
        await upsertCloudflareRecord(
          input.workspaceId,
          cfCtx.cfCreds,
          cfCtx.cfZone.cfZoneId,
          {
            type: "TXT",
            name: challenge.domain,
            content: challenge.value,
            ttl: 1,
            proxied: false,
          },
        );
        await verifyVercelAttachment(
          input.workspaceId,
          vcCreds,
          vercelProjectRow.externalProjectId,
          fqdn,
          externalTeamId,
        );
      }
    }

    const cfg = await fetchVercelDomainDnsConfig(
      input.workspaceId,
      vcCreds,
      fqdn,
      externalTeamId,
    );
    const dynamicCname = [...cfg.recommendedCNAME].sort(
      (a, b) => a.rank - b.rank,
    )[0]?.value;
    const dynamicIp = [...cfg.recommendedIPv4].sort((a, b) => a.rank - b.rank)[0]
      ?.value[0];

    if (dynamicCname) {
      resolvedType = "CNAME";
      resolvedValue = dynamicCname;
    } else if (dynamicIp) {
      resolvedType = "A";
      resolvedValue = dynamicIp;
    } else {
      throw new Error("Vercel returned no recommended DNS target for subdomain.");
    }

    await appendOperationLog({
      workspaceId: input.workspaceId,
      jobId: job.id,
      stepIndex: 2,
      stepName: "Attach subdomain to Vercel project",
      provider: "vercel",
      status: "succeeded",
      message: `Attached ${fqdn} -> ${vercelProjectRow.name}; Vercel recommended ${resolvedType} ${resolvedValue}.`,
    });
  } else {
    if (!resolvedValue) {
      throw new Error("Select a Vercel project or provide a DNS target value.");
    }
  }

  const safeProxied = input.vercelProjectId
    ? false
    : Boolean(input.proxied) &&
      isCloudflareProxyEligible({
        type: resolvedType,
        name: fqdn,
        content: resolvedValue,
      });

  const validated = validateDnsRecordInput({
    type: resolvedType,
    name: fqdn,
    content: resolvedValue,
    ttl: 1,
    proxied: safeProxied,
  });

  // 3. Create Cloudflare DNS record if Cloudflare zone is active/configured
  const cfCtx = await resolveCloudflareContext(input.workspaceId, rootDomain.id);
  let dnsRecordDbId: string | null = null;
  let dnsVerified = false;
  let sslStatus: "pending" | "active" | "error" = "pending";
  let subStatus:
    | "configuring"
    | "verifying"
    | "active"
    | "degraded"
    | "manual_required" = "configuring";

  if (cfCtx) {
    // Check live Cloudflare records for direct conflict as well
    const cfLive = await fetchCloudflareRecords(
      input.workspaceId,
      cfCtx.cfCreds,
      cfCtx.cfZone.cfZoneId,
    );
    const liveConflict = cfLive.find(
      (r) =>
        r.name.toLowerCase() === fqdn &&
        ["A", "AAAA", "CNAME", "MX", "SRV", "NS"].includes(r.type.toUpperCase()),
    );
    if (liveConflict) {
      throw new Error(
        `Cloudflare already has a conflicting ${liveConflict.type} record for ${fqdn}.`,
      );
    }

    const upserted = await upsertCloudflareRecord(
      input.workspaceId,
      cfCtx.cfCreds,
      cfCtx.cfZone.cfZoneId,
      {
        type: validated.type,
        name: fqdn,
        content: validated.content,
        ttl: validated.ttl,
        proxied: validated.proxied,
      },
    );

    const [insertedRec] = await db
      .insert(dnsRecords)
      .values({
        workspaceId: input.workspaceId,
        domainId: rootDomain.id,
        cloudflareZoneId: cfCtx.cfZone.id,
        sourceProvider: "cloudflare",
        externalRecordId: upserted.externalRecordId,
        recordType: validated.type,
        name: fqdn,
        content: validated.content,
        ttl: validated.ttl,
        proxied: upserted.proxied,
        proxyEligible: isCloudflareProxyEligible({
          type: validated.type,
          name: fqdn,
          content: validated.content,
        }),
        managedByDomyn: true,
        isCriticalEmailOrVerify: false,
      })
      .returning();

    dnsRecordDbId = insertedRec!.id;

    await appendOperationLog({
      workspaceId: input.workspaceId,
      jobId: job.id,
      stepIndex: 4,
      stepName: "Create Cloudflare DNS record",
      provider: "cloudflare",
      status: "succeeded",
      message: `Created ${validated.type} ${fqdn} -> ${validated.content} (proxied=${upserted.proxied}).`,
    });

    // 4. Verify DNS, Vercel attachment, and SSL
    const dnsCheck = await verifyDnsRecordResolution(input.workspaceId, fqdn, {
      type: validated.type as "CNAME" | "A" | "AAAA",
      content: validated.content,
    });
    dnsVerified = dnsCheck.verified;

    if (vercelProjectRow) {
      const { credentials: vcCreds } = await loadDecryptedProviderConnection(
        input.workspaceId,
        vercelProjectRow.connectionId,
      );
      if (vcCreds.provider === "vercel") {
        const [att, cfg] = await Promise.all([
          inspectVercelAttachment(
            input.workspaceId,
            vcCreds,
            vercelProjectRow.externalProjectId,
            fqdn,
            externalTeamId,
          ),
          fetchVercelDomainDnsConfig(
            input.workspaceId,
            vcCreds,
            fqdn,
            externalTeamId,
          ),
        ]);
        vercelVerified = att.verified && !cfg.misconfigured;

        await db
          .insert(domainProjectMappings)
          .values({
            workspaceId: input.workspaceId,
            domainId: rootDomain.id,
            vercelProjectId: vercelProjectRow.id,
            attachedHostname: fqdn,
            vercelVerified: att.verified,
            verificationChallengesJson: att.verification,
            recommendedDnsJson: {
              recommendedIPv4: cfg.recommendedIPv4,
              recommendedCNAME: cfg.recommendedCNAME,
              configuredBy: cfg.configuredBy,
            },
            dnsConfigured: !cfg.misconfigured,
            misconfigured: cfg.misconfigured,
            sslStatus: "active",
            lastVerifiedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: [
              domainProjectMappings.workspaceId,
              domainProjectMappings.attachedHostname,
            ],
            set: {
              vercelProjectId: vercelProjectRow.id,
              vercelVerified: att.verified,
              dnsConfigured: !cfg.misconfigured,
              misconfigured: cfg.misconfigured,
              sslStatus: "active",
              lastVerifiedAt: new Date(),
              updatedAt: new Date(),
            },
          });
      }
    }

    const tlsCheck = await verifyTlsEndpoint(input.workspaceId, fqdn);
    sslStatus = tlsCheck.active ? "active" : "pending";
    const fullReady =
      dnsVerified && sslStatus === "active" && (!vercelProjectRow || vercelVerified);
    subStatus = fullReady ? "active" : "verifying";

    await appendOperationLog({
      workspaceId: input.workspaceId,
      jobId: job.id,
      stepIndex: 6,
      stepName: "Verify subdomain DNS & SSL",
      status: fullReady ? "succeeded" : "waiting",
      message: fullReady
        ? `Subdomain ${fqdn} verified active with TLS certificate.`
        : `Created ${fqdn}; awaiting DNS/TLS propagation completion.`,
    });

    await transitionJobState(input.workspaceId, job.id, {
      state: fullReady ? "completed" : "verifying",
      currentStep: fullReady ? "completed" : "verify_subdomain",
      completedAt: fullReady ? new Date() : null,
    });
  } else {
    subStatus = "manual_required";
    await transitionJobState(input.workspaceId, job.id, {
      state: "requires_manual_action",
      currentStep: "manual_subdomain_dns",
      manualInstructionsJson: {
        reason: `Root domain ${rootDomain.fqdn} does not have an active Cloudflare zone yet.`,
        steps: [
          `Add ${validated.type} record "${fqdn}" -> "${validated.content}" at your DNS provider.`,
          "Verify subdomain in Domyn once propagated.",
        ],
      },
    });
  }

  const [createdSub] = await db
    .insert(subdomains)
    .values({
      workspaceId: input.workspaceId,
      domainId: rootDomain.id,
      label: cleanLabel,
      fqdn,
      vercelProjectId: vercelProjectRow?.id ?? null,
      dnsRecordId: dnsRecordDbId,
      targetType: resolvedType,
      targetValue: validated.content,
      proxied: validated.proxied,
      vercelVerified,
      dnsVerified,
      sslStatus,
      status: subStatus,
      createdByUserId: input.actorUserId,
    })
    .returning();

  await recordAuditEvent({
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
    action: "subdomain.created",
    resourceType: "subdomain",
    resourceId: fqdn,
    outcome: "success",
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
    metadata: {
      targetType: resolvedType,
      targetValue: validated.content,
      vercelProject: vercelProjectRow?.name ?? null,
      status: subStatus,
    },
  });

  const all = await listWorkspaceSubdomains(input.workspaceId, { q: fqdn });
  return all.find((s) => s.id === createdSub!.id)!;
}

export async function reassignSubdomainWorkflow(input: {
  workspaceId: string;
  subdomainId: string;
  vercelProjectId?: string | null;
  targetType?: "CNAME" | "A" | "AAAA";
  targetValue?: string;
  proxied?: boolean;
  actorUserId: string;
  ipAddress: string | null;
  userAgent: string | null;
}): Promise<SubdomainListItem> {
  const db = await getDb();
  const [sub] = await db
    .select()
    .from(subdomains)
    .where(
      and(
        eq(subdomains.id, input.subdomainId),
        eq(subdomains.workspaceId, input.workspaceId),
      ),
    )
    .limit(1);
  if (!sub) throw new Error("Subdomain not found in workspace.");

  // Detach previous Vercel project if switching projects
  if (
    sub.vercelProjectId &&
    sub.vercelProjectId !== (input.vercelProjectId ?? null)
  ) {
    const [oldProj] = await db
      .select({
        project: vercelProjects,
        externalTeamId: vercelTeams.vercelTeamId,
      })
      .from(vercelProjects)
      .leftJoin(vercelTeams, eq(vercelProjects.vercelTeamId, vercelTeams.id))
      .where(eq(vercelProjects.id, sub.vercelProjectId))
      .limit(1);
    if (oldProj) {
      const { credentials: oldVc } = await loadDecryptedProviderConnection(
        input.workspaceId,
        oldProj.project.connectionId,
      );
      if (oldVc.provider === "vercel") {
        await detachVercelProjectDomain(
          input.workspaceId,
          oldVc,
          oldProj.project.externalProjectId,
          sub.fqdn,
          oldProj.externalTeamId,
        ).catch(() => undefined);
      }
    }
    await db
      .delete(domainProjectMappings)
      .where(
        and(
          eq(domainProjectMappings.workspaceId, input.workspaceId),
          eq(domainProjectMappings.attachedHostname, sub.fqdn),
        ),
      );
  }

  let newType: "CNAME" | "A" | "AAAA" = input.targetType ?? "CNAME";
  let newValue = input.targetValue?.trim() ?? "";
  let newProjId: string | null = null;
  let vercelVerified = false;

  if (input.vercelProjectId) {
    const [newProj] = await db
      .select({
        project: vercelProjects,
        externalTeamId: vercelTeams.vercelTeamId,
      })
      .from(vercelProjects)
      .leftJoin(vercelTeams, eq(vercelProjects.vercelTeamId, vercelTeams.id))
      .where(
        and(
          eq(vercelProjects.id, input.vercelProjectId),
          eq(vercelProjects.workspaceId, input.workspaceId),
        ),
      )
      .limit(1);
    if (!newProj) throw new Error("Target Vercel project not found.");
    newProjId = newProj.project.id;

    const { credentials: vcCreds } = await loadDecryptedProviderConnection(
      input.workspaceId,
      newProj.project.connectionId,
    );
    if (vcCreds.provider !== "vercel") throw new Error("Credential mismatch.");

    await attachVercelProjectDomain(input.workspaceId, vcCreds, {
      projectId: newProj.project.externalProjectId,
      domain: sub.fqdn,
      teamId: newProj.externalTeamId,
    });
    const cfg = await fetchVercelDomainDnsConfig(
      input.workspaceId,
      vcCreds,
      sub.fqdn,
      newProj.externalTeamId,
    );
    const cname = [...cfg.recommendedCNAME].sort((a, b) => a.rank - b.rank)[0]
      ?.value;
    const ipv4 = [...cfg.recommendedIPv4].sort((a, b) => a.rank - b.rank)[0]
      ?.value[0];

    if (cname) {
      newType = "CNAME";
      newValue = cname;
    } else if (ipv4) {
      newType = "A";
      newValue = ipv4;
    } else {
      throw new Error("Vercel returned no DNS target for reassigned project.");
    }

    const att = await inspectVercelAttachment(
      input.workspaceId,
      vcCreds,
      newProj.project.externalProjectId,
      sub.fqdn,
      newProj.externalTeamId,
    );
    vercelVerified = att.verified;
  } else if (!newValue) {
    throw new Error("Provide either a Vercel project or DNS target value.");
  }

  const safeProxied = input.vercelProjectId
    ? false
    : Boolean(input.proxied) &&
      isCloudflareProxyEligible({
        type: newType,
        name: sub.fqdn,
        content: newValue,
      });

  const validated = validateDnsRecordInput({
    type: newType,
    name: sub.fqdn,
    content: newValue,
    ttl: 1,
    proxied: safeProxied,
  });

  const cfCtx = await resolveCloudflareContext(input.workspaceId, sub.domainId);
  let dnsVerified = false;
  let sslStatus: "pending" | "active" | "error" = "pending";
  const dnsRecId = sub.dnsRecordId;

  if (cfCtx) {
    // Replace previous managed record on Cloudflare safely
    const cfRecs = await fetchCloudflareRecords(
      input.workspaceId,
      cfCtx.cfCreds,
      cfCtx.cfZone.cfZoneId,
    );
    for (const r of cfRecs) {
      if (
        !isCriticalDnsRecord(r) &&
        r.name.toLowerCase() === sub.fqdn &&
        ["A", "AAAA", "CNAME"].includes(r.type.toUpperCase()) &&
        r.externalRecordId
      ) {
        await removeCloudflareRecord(
          input.workspaceId,
          cfCtx.cfCreds,
          cfCtx.cfZone.cfZoneId,
          r.externalRecordId,
        );
      }
    }

    const upserted = await upsertCloudflareRecord(
      input.workspaceId,
      cfCtx.cfCreds,
      cfCtx.cfZone.cfZoneId,
      {
        type: validated.type,
        name: sub.fqdn,
        content: validated.content,
        ttl: validated.ttl,
        proxied: validated.proxied,
      },
    );

    if (dnsRecId) {
      await db
        .update(dnsRecords)
        .set({
          externalRecordId: upserted.externalRecordId,
          recordType: validated.type,
          content: validated.content,
          proxied: upserted.proxied,
          lastSyncedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(dnsRecords.id, dnsRecId));
    }

    const dnsCheck = await verifyDnsRecordResolution(input.workspaceId, sub.fqdn, {
      type: validated.type as "CNAME" | "A" | "AAAA",
      content: validated.content,
    });
    dnsVerified = dnsCheck.verified;

    if (newProjId) {
      await db
        .insert(domainProjectMappings)
        .values({
          workspaceId: input.workspaceId,
          domainId: sub.domainId,
          vercelProjectId: newProjId,
          attachedHostname: sub.fqdn,
          vercelVerified,
          dnsConfigured: dnsVerified,
          misconfigured: !dnsVerified,
          sslStatus: "active",
          lastVerifiedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [
            domainProjectMappings.workspaceId,
            domainProjectMappings.attachedHostname,
          ],
          set: {
            vercelProjectId: newProjId,
            vercelVerified,
            dnsConfigured: dnsVerified,
            misconfigured: !dnsVerified,
            sslStatus: "active",
            lastVerifiedAt: new Date(),
            updatedAt: new Date(),
          },
        });
    }

    const tlsCheck = await verifyTlsEndpoint(input.workspaceId, sub.fqdn);
    sslStatus = tlsCheck.active ? "active" : "pending";
  }

  const nextStatus =
    dnsVerified && sslStatus === "active" && (!newProjId || vercelVerified)
      ? "active"
      : cfCtx
        ? "verifying"
        : "manual_required";

  await db
    .update(subdomains)
    .set({
      vercelProjectId: newProjId,
      targetType: newType,
      targetValue: validated.content,
      proxied: validated.proxied,
      vercelVerified,
      dnsVerified,
      sslStatus,
      status: nextStatus,
      updatedAt: new Date(),
    })
    .where(eq(subdomains.id, sub.id));

  await recordAuditEvent({
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
    action: "subdomain.reassigned",
    resourceType: "subdomain",
    resourceId: sub.fqdn,
    outcome: "success",
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
    metadata: {
      newTargetType: newType,
      newTargetValue: validated.content,
      newVercelProjectId: newProjId,
    },
  });

  const all = await listWorkspaceSubdomains(input.workspaceId, { q: sub.fqdn });
  return all.find((s) => s.id === sub.id)!;
}

export async function verifySubdomainWorkflow(input: {
  workspaceId: string;
  subdomainId: string;
}): Promise<SubdomainListItem> {
  const db = await getDb();
  const [sub] = await db
    .select()
    .from(subdomains)
    .where(
      and(
        eq(subdomains.id, input.subdomainId),
        eq(subdomains.workspaceId, input.workspaceId),
      ),
    )
    .limit(1);
  if (!sub) throw new Error("Subdomain not found in workspace.");

  const dnsCheck = await verifyDnsRecordResolution(input.workspaceId, sub.fqdn, {
    type: sub.targetType,
    content: sub.targetValue,
  });

  let vercelVerified = sub.vercelVerified;
  if (sub.vercelProjectId) {
    const [projRow] = await db
      .select({
        project: vercelProjects,
        externalTeamId: vercelTeams.vercelTeamId,
      })
      .from(vercelProjects)
      .leftJoin(vercelTeams, eq(vercelProjects.vercelTeamId, vercelTeams.id))
      .where(eq(vercelProjects.id, sub.vercelProjectId))
      .limit(1);

    if (projRow) {
      const { credentials: vcCreds } = await loadDecryptedProviderConnection(
        input.workspaceId,
        projRow.project.connectionId,
      );
      if (vcCreds.provider === "vercel") {
        const [att, cfg] = await Promise.all([
          inspectVercelAttachment(
            input.workspaceId,
            vcCreds,
            projRow.project.externalProjectId,
            sub.fqdn,
            projRow.externalTeamId,
          ).catch(() => null),
          fetchVercelDomainDnsConfig(
            input.workspaceId,
            vcCreds,
            sub.fqdn,
            projRow.externalTeamId,
          ).catch(() => null),
        ]);
        vercelVerified = Boolean(att?.verified && cfg && !cfg.misconfigured);
      }
    }
  }

  const tlsCheck = await verifyTlsEndpoint(input.workspaceId, sub.fqdn);
  const sslStatus = tlsCheck.active ? "active" : "pending";
  const ready =
    dnsCheck.verified && sslStatus === "active" && (!sub.vercelProjectId || vercelVerified);

  await db
    .update(subdomains)
    .set({
      dnsVerified: dnsCheck.verified,
      vercelVerified,
      sslStatus,
      status: ready ? "active" : "verifying",
      updatedAt: new Date(),
    })
    .where(eq(subdomains.id, sub.id));

  const all = await listWorkspaceSubdomains(input.workspaceId, { q: sub.fqdn });
  return all.find((s) => s.id === sub.id)!;
}

export async function deleteSubdomainWorkflow(input: {
  workspaceId: string;
  subdomainId: string;
  actorUserId: string;
  ipAddress: string | null;
  userAgent: string | null;
}): Promise<void> {
  const db = await getDb();
  const [sub] = await db
    .select()
    .from(subdomains)
    .where(
      and(
        eq(subdomains.id, input.subdomainId),
        eq(subdomains.workspaceId, input.workspaceId),
      ),
    )
    .limit(1);
  if (!sub) throw new Error("Subdomain not found in workspace.");

  // 1. Remove Domyn-managed DNS record from Cloudflare safely (never touches MX/TXT)
  const cfCtx = await resolveCloudflareContext(input.workspaceId, sub.domainId);
  if (cfCtx && sub.dnsRecordId) {
    const [recRow] = await db
      .select()
      .from(dnsRecords)
      .where(
        and(
          eq(dnsRecords.id, sub.dnsRecordId),
          eq(dnsRecords.domainId, sub.domainId),
          eq(dnsRecords.managedByDomyn, true),
        ),
      )
      .limit(1);

    if (recRow?.externalRecordId) {
      await removeCloudflareRecord(
        input.workspaceId,
        cfCtx.cfCreds,
        cfCtx.cfZone.cfZoneId,
        recRow.externalRecordId,
      ).catch(() => undefined);
    }
    if (recRow) {
      await db.delete(dnsRecords).where(eq(dnsRecords.id, recRow.id));
    }
  }

  // 2. Detach subdomain from Vercel project if linked
  if (sub.vercelProjectId) {
    const [projRow] = await db
      .select({
        project: vercelProjects,
        externalTeamId: vercelTeams.vercelTeamId,
      })
      .from(vercelProjects)
      .leftJoin(vercelTeams, eq(vercelProjects.vercelTeamId, vercelTeams.id))
      .where(eq(vercelProjects.id, sub.vercelProjectId))
      .limit(1);
    if (projRow) {
      const { credentials: vcCreds } = await loadDecryptedProviderConnection(
        input.workspaceId,
        projRow.project.connectionId,
      );
      if (vcCreds.provider === "vercel") {
        await detachVercelProjectDomain(
          input.workspaceId,
          vcCreds,
          projRow.project.externalProjectId,
          sub.fqdn,
          projRow.externalTeamId,
        ).catch(() => undefined);
      }
    }
    await db
      .delete(domainProjectMappings)
      .where(
        and(
          eq(domainProjectMappings.workspaceId, input.workspaceId),
          eq(domainProjectMappings.attachedHostname, sub.fqdn),
        ),
      );
  }

  // 3. Delete subdomain record
  await db
    .delete(subdomains)
    .where(
      and(
        eq(subdomains.id, sub.id),
        eq(subdomains.workspaceId, input.workspaceId),
      ),
    );

  await recordAuditEvent({
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
    action: "subdomain.deleted",
    resourceType: "subdomain",
    resourceId: sub.fqdn,
    outcome: "success",
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
  });
}

registerJobHandler("subdomain_provision", async (job) => {
  const payload = job.payloadJson as { fqdn?: string };
  if (!payload.fqdn) return;
  const subs = await listWorkspaceSubdomains(job.workspaceId, { q: payload.fqdn });
  const target = subs.find((s) => s.fqdn === payload.fqdn);
  if (target) {
    await verifySubdomainWorkflow({
      workspaceId: job.workspaceId,
      subdomainId: target.id,
    });
  }
});
