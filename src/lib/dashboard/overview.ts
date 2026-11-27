import { and, count, desc, eq, gte, inArray, isNotNull, lte, sql } from "drizzle-orm";
import { getDb } from "@/db";
import {
  auditEvents,
  automationJobs,
  domainProjectMappings,
  domains,
  providerConnections,
  subdomains,
} from "@/db/schema";

export interface OverviewSnapshot {
  stats: {
    totalDomains: number;
    connectedProviders: number;
    cloudflareProtectedDomains: number;
    vercelConnectedDomains: number;
    pendingConfigurations: number;
    expiringDomainsCount: number;
    configuredSubdomains: number;
  };
  expiringDomains: Array<{
    id: string;
    fqdn: string;
    registrarProvider: string;
    expiresAt: string;
    autoRenew: boolean | null;
  }>;
  recentActivities: Array<{
    id: string;
    action: string;
    resourceType: string;
    resourceId: string | null;
    outcome: string;
    createdAt: string;
    metadataJson: Record<string, unknown>;
  }>;
}

export async function getWorkspaceOverview(
  workspaceId: string,
): Promise<OverviewSnapshot> {
  const db = await getDb();
  const now = new Date();
  const thirtyDaysOut = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

  const [
    totalDomainsRow,
    connectedProvidersRow,
    cloudflareProtectedRow,
    vercelConnectedRow,
    pendingJobsRow,
    pendingDomainsRow,
    expiringRows,
    subdomainsRow,
    recentRows,
  ] = await Promise.all([
    db
      .select({ value: count() })
      .from(domains)
      .where(eq(domains.workspaceId, workspaceId)),
    db
      .select({ value: count() })
      .from(providerConnections)
      .where(
        and(
          eq(providerConnections.workspaceId, workspaceId),
          eq(providerConnections.status, "connected"),
        ),
      ),
    db
      .select({ value: count() })
      .from(domains)
      .where(
        and(
          eq(domains.workspaceId, workspaceId),
          eq(domains.cloudflareStatus, "active"),
        ),
      ),
    db
      .select({
        value: sql<number>`count(distinct ${domainProjectMappings.domainId})::int`,
      })
      .from(domainProjectMappings)
      .where(eq(domainProjectMappings.workspaceId, workspaceId)),
    db
      .select({ value: count() })
      .from(automationJobs)
      .where(
        and(
          eq(automationJobs.workspaceId, workspaceId),
          inArray(automationJobs.state, [
            "pending",
            "validating",
            "awaiting_approval",
            "configuring",
            "propagating",
            "verifying",
            "requires_manual_action",
          ]),
        ),
      ),
    db
      .select({ value: count() })
      .from(domains)
      .where(
        and(
          eq(domains.workspaceId, workspaceId),
          inArray(domains.overallStatus, ["action_required", "configuring", "degraded"]),
        ),
      ),
    db
      .select({
        id: domains.id,
        fqdn: domains.fqdn,
        registrarProvider: domains.registrarProvider,
        expiresAt: domains.expiresAt,
        autoRenew: domains.autoRenew,
      })
      .from(domains)
      .where(
        and(
          eq(domains.workspaceId, workspaceId),
          isNotNull(domains.expiresAt),
          gte(domains.expiresAt, now),
          lte(domains.expiresAt, thirtyDaysOut),
        ),
      )
      .orderBy(domains.expiresAt)
      .limit(5),
    db
      .select({ value: count() })
      .from(subdomains)
      .where(eq(subdomains.workspaceId, workspaceId)),
    db
      .select({
        id: auditEvents.id,
        action: auditEvents.action,
        resourceType: auditEvents.resourceType,
        resourceId: auditEvents.resourceId,
        outcome: auditEvents.outcome,
        createdAt: auditEvents.createdAt,
        metadataJson: auditEvents.metadataJson,
      })
      .from(auditEvents)
      .where(eq(auditEvents.workspaceId, workspaceId))
      .orderBy(desc(auditEvents.createdAt))
      .limit(10),
  ]);

  return {
    stats: {
      totalDomains: Number(totalDomainsRow[0]?.value ?? 0),
      connectedProviders: Number(connectedProvidersRow[0]?.value ?? 0),
      cloudflareProtectedDomains: Number(cloudflareProtectedRow[0]?.value ?? 0),
      vercelConnectedDomains: Number(vercelConnectedRow[0]?.value ?? 0),
      pendingConfigurations:
        Number(pendingJobsRow[0]?.value ?? 0) +
        Number(pendingDomainsRow[0]?.value ?? 0),
      expiringDomainsCount: expiringRows.length,
      configuredSubdomains: Number(subdomainsRow[0]?.value ?? 0),
    },
    expiringDomains: expiringRows.map((d) => ({
      id: d.id,
      fqdn: d.fqdn,
      registrarProvider: d.registrarProvider,
      expiresAt: d.expiresAt ? d.expiresAt.toISOString() : "",
      autoRenew: d.autoRenew,
    })),
    recentActivities: recentRows.map((a) => ({
      id: a.id,
      action: a.action,
      resourceType: a.resourceType,
      resourceId: a.resourceId,
      outcome: a.outcome,
      createdAt: a.createdAt.toISOString(),
      metadataJson: a.metadataJson,
    })),
  };
}
