import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import {
  auditEvents,
  cloudflareZones,
  domains,
  providerConnections,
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
import { startCloudflareProtectionJob } from "./cloudflare-protect";
import { verifyAuthoritativeNameservers } from "@/lib/dns/verifier";

export interface RollbackRunbook {
  available: boolean;
  summary: string;
  originalNameservers: string[];
  originalDnsRecordCount: number;
  steps: string[];
}

export function buildJobRollbackRunbook(job: AutomationJobDto): RollbackRunbook {
  const snap = job.rollbackSnapshot as {
    capturedAt?: string;
    originalNameservers?: string[];
    originalDnsRecords?: unknown[];
  } | null;

  const originalNs = Array.isArray(snap?.originalNameservers)
    ? snap.originalNameservers.map(String)
    : [];
  const originalCount = Array.isArray(snap?.originalDnsRecords)
    ? snap.originalDnsRecords.length
    : 0;

  if (!snap || originalNs.length === 0) {
    return {
      available: false,
      summary:
        "No registrar nameservers were altered by this workflow or no rollback snapshot was captured yet.",
      originalNameservers: [],
      originalDnsRecordCount: originalCount,
      steps: [
        "Verify current registrar nameservers match your intended authoritative DNS host.",
        "If an incomplete record was created in Cloudflare or Vercel, re-run verification or inspect DNS Records before removing anything.",
      ],
    };
  }

  return {
    available: true,
    summary: `Captured ${originalCount} DNS record(s) and original nameservers [${originalNs.join(", ")}] prior to changes.`,
    originalNameservers: originalNs,
    originalDnsRecordCount: originalCount,
    steps: [
      `Confirm your original DNS host still contains all ${originalCount} snapshot DNS record(s) (especially MX, SPF, DKIM, and DMARC TXT records).`,
      `Revert registrar nameservers for ${job.domainFqdn ?? "domain"} back to: ${originalNs.join(", ")}.`,
      "Allow up to TTL expiry (typically 5–60 minutes) for recursive resolvers to resume routing to original nameservers.",
      "Run Sync Providers inside Domyn to re-index the restored configuration.",
    ],
  };
}

export async function startBulkCloudflareProtectWorkflow(input: {
  workspaceId: string;
  domainIds: string[];
  actorUserId: string;
  ipAddress: string | null;
  userAgent: string | null;
}): Promise<{
  parentJob: AutomationJobDto;
  jobs: AutomationJobDto[];
  errors: Array<{ domainId: string; fqdn?: string; message: string }>;
}> {
  const uniqueIds = Array.from(new Set(input.domainIds));
  if (uniqueIds.length === 0) {
    throw new Error("Select at least one domain for bulk protection.");
  }

  const { job: parentJob } = await createOrReuseJob({
    workspaceId: input.workspaceId,
    domainId: null,
    jobType: "bulk_protect",
    idempotencyKey: `bulk_cf_protect:${input.workspaceId}:${Date.now()}`,
    totalSteps: uniqueIds.length,
    payload: { domainIds: uniqueIds },
    initiatedByUserId: input.actorUserId,
  });

  await transitionJobState(input.workspaceId, parentJob.id, {
    state: "configuring",
    currentStep: "fan_out_domains",
    startedAt: new Date(),
  });

  const db = await getDb();
  const jobs: AutomationJobDto[] = [];
  const errors: Array<{ domainId: string; fqdn?: string; message: string }> = [];

  for (let i = 0; i < uniqueIds.length; i++) {
    const domainId = uniqueIds[i]!;
    const [dom] = await db
      .select()
      .from(domains)
      .where(
        and(eq(domains.id, domainId), eq(domains.workspaceId, input.workspaceId)),
      )
      .limit(1);

    if (!dom) {
      const msg = `Domain ${domainId} not found in workspace.`;
      errors.push({ domainId, message: msg });
      await appendOperationLog({
        workspaceId: input.workspaceId,
        jobId: parentJob.id,
        stepIndex: i + 1,
        stepName: `Bulk isolate ${domainId}`,
        status: "failed",
        message: msg,
      });
      continue;
    }

    try {
      const child = await startCloudflareProtectionJob({
        workspaceId: input.workspaceId,
        domainId: dom.id,
        actorUserId: input.actorUserId,
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
      });
      jobs.push(child);
      await appendOperationLog({
        workspaceId: input.workspaceId,
        jobId: parentJob.id,
        stepIndex: i + 1,
        stepName: `Prepared ${dom.fqdn}`,
        provider: "cloudflare",
        status: "succeeded",
        message: `Queued Cloudflare workflow (${child.state.replace(/_/g, " ")}) for ${dom.fqdn}.`,
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Failed to prepare domain protection.";
      errors.push({ domainId: dom.id, fqdn: dom.fqdn, message: msg });
      await appendOperationLog({
        workspaceId: input.workspaceId,
        jobId: parentJob.id,
        stepIndex: i + 1,
        stepName: `Skipped ${dom.fqdn}`,
        provider: "cloudflare",
        status: "failed",
        message: msg,
      });
    }
  }

  const finalState =
    jobs.length === 0 && errors.length > 0 ? "failed" : "completed";
  await transitionJobState(input.workspaceId, parentJob.id, {
    state: finalState,
    currentStep: finalState === "completed" ? "completed" : "partial_failure",
    completedAt: new Date(),
    errorMessage:
      errors.length > 0
        ? `${errors.length} of ${uniqueIds.length} domain(s) reported issues.`
        : null,
  });

  await recordAuditEvent({
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
    action: "automation.bulk_protect_executed",
    resourceType: "workspace",
    resourceId: input.workspaceId,
    outcome: jobs.length > 0 ? "success" : "failure",
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
    metadata: {
      requestedCount: uniqueIds.length,
      startedCount: jobs.length,
      errorCount: errors.length,
    },
  });

  return {
    parentJob: (await getJobDetail(input.workspaceId, parentJob.id))!,
    jobs,
    errors,
  };
}

export async function runWorkspaceDriftAndExpiryMonitor(workspaceId: string): Promise<{
  expiringDomains: string[];
  expiringTokens: string[];
  driftedDomains: string[];
}> {
  const db = await getDb();
  const now = new Date();
  const thirtyDays = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  const fourteenDays = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000);

  const [wsDomains, wsConns, wsZones] = await Promise.all([
    db.select().from(domains).where(eq(domains.workspaceId, workspaceId)),
    db
      .select()
      .from(providerConnections)
      .where(eq(providerConnections.workspaceId, workspaceId)),
    db
      .select()
      .from(cloudflareZones)
      .where(eq(cloudflareZones.workspaceId, workspaceId)),
  ]);

  const expiringDomains = wsDomains
    .filter((d) => d.expiresAt && d.expiresAt <= thirtyDays)
    .map((d) => d.fqdn);

  const expiringTokens: string[] = [];
  for (const conn of wsConns) {
    if (
      conn.status === "connected" &&
      conn.tokenExpiresAt &&
      conn.tokenExpiresAt <= fourteenDays
    ) {
      await db
        .update(providerConnections)
        .set({ status: "expiring", updatedAt: now })
        .where(eq(providerConnections.id, conn.id));
      expiringTokens.push(`${conn.provider}:${conn.label}`);
    }
  }

  const driftedDomains: string[] = [];
  for (const zone of wsZones) {
    if (zone.zoneStatus !== "active") continue;
    const dom = wsDomains.find((d) => d.id === zone.domainId);
    if (!dom) continue;
    const nsCheck = await verifyAuthoritativeNameservers(
      workspaceId,
      dom.fqdn,
      zone.assignedNameserversJson,
    );
    if (!nsCheck.matched && dom.cloudflareStatus === "active") {
      await db
        .update(domains)
        .set({
          cloudflareStatus: "pending_ns",
          overallStatus: "degraded",
          updatedAt: now,
        })
        .where(eq(domains.id, dom.id));
      driftedDomains.push(dom.fqdn);
    }
  }

  if (
    expiringDomains.length > 0 ||
    expiringTokens.length > 0 ||
    driftedDomains.length > 0
  ) {
    await recordAuditEvent({
      workspaceId,
      actorUserId: null,
      action: "monitor.drift_and_expiry_scan",
      resourceType: "workspace",
      resourceId: workspaceId,
      outcome: "success",
      metadata: {
        expiringDomainsCount: expiringDomains.length,
        expiringTokensCount: expiringTokens.length,
        driftedDomainsCount: driftedDomains.length,
      },
    });
  }

  return { expiringDomains, expiringTokens, driftedDomains };
}

export async function listWorkspaceAuditEvents(
  workspaceId: string,
  filters: {
    action?: string;
    outcome?: string;
    q?: string;
    limit?: number;
  } = {},
) {
  const db = await getDb();
  const conditions = [eq(auditEvents.workspaceId, workspaceId)];
  if (filters.outcome && filters.outcome !== "all") {
    conditions.push(
      eq(auditEvents.outcome, filters.outcome as "success" | "denied" | "failure"),
    );
  }

  const rows = await db
    .select()
    .from(auditEvents)
    .where(and(...conditions))
    .orderBy(desc(auditEvents.createdAt))
    .limit(filters.limit ?? 200);

  const query = filters.q?.trim().toLowerCase() ?? "";
  const actionPrefix = filters.action?.trim().toLowerCase() ?? "";

  return rows
    .filter((row) => {
      if (
        actionPrefix &&
        actionPrefix !== "all" &&
        !row.action.toLowerCase().startsWith(actionPrefix)
      ) {
        return false;
      }
      if (query) {
        const hay = `${row.action} ${row.resourceType} ${row.resourceId ?? ""}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    })
    .map((row) => ({
      id: row.id,
      action: row.action,
      resourceType: row.resourceType,
      resourceId: row.resourceId,
      outcome: row.outcome,
      actorUserId: row.actorUserId,
      ipAddress: row.ipAddress,
      metadata: row.metadataJson,
      createdAt: row.createdAt.toISOString(),
    }));
}

registerJobHandler("bulk_protect", async () => {
  // Parent bulk job transitions synchronously at fan-out creation time
});
