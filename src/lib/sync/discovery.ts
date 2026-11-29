import { and, asc, desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import {
  auditEvents,
  automationJobs,
  cloudflareZones,
  dnsRecords,
  domainOwnershipLinks,
  domainProjectMappings,
  domains,
  nameserverConfigurations,
  providerConnections,
  subdomains,
  vercelProjects,
  vercelTeams,
  type DomainOverallStatus,
  type ProviderType,
} from "@/db/schema";
import { recordAuditEvent } from "@/lib/automation/audit";
import {
  fetchCloudflareRecords,
  fetchCloudflareRegistrarDomains,
  fetchCloudflareZones,
  fetchRegistrarDnsRecords,
  fetchRegistrarDomains,
  fetchVercelAccountDomains,
  fetchVercelDomainDnsConfig,
  fetchVercelProjectDomains,
  fetchVercelProjects,
  fetchVercelTeams,
  loadDecryptedProviderConnection,
} from "@/lib/providers/registry";
import {
  detectRegistrarViaRdap,
  normalizeRegistrarSlug,
} from "@/lib/providers/registrar-links";
import type { DiscoveredDnsRecord } from "@/lib/providers/types";
import { deterministicUuid } from "@/lib/security/ids";
import {
  isCloudflareProxyEligible,
  normalizeDomainFqdn,
} from "@/lib/security/validators";

const SHARED_PLATFORM_SUFFIXES = [
  "vercel.app",
  "now.sh",
  "vercel.dev",
  "netlify.app",
  "pages.dev",
  "workers.dev",
  "github.io",
  "onrender.com",
  "herokuapp.com",
  "fly.dev",
] as const;

export function isSharedPlatformDomain(fqdnOrHost: string): boolean {
  const clean = normalizeDomainFqdn(fqdnOrHost);
  return SHARED_PLATFORM_SUFFIXES.some(
    (suffix) => clean === suffix || clean.endsWith(`.${suffix}`),
  );
}

export interface DomainListItem {
  id: string;
  fqdn: string;
  unicodeName: string;
  registrarProvider: string;
  registrationStatus: string;
  expiresAt: string | null;
  autoRenew: boolean | null;
  transferLocked: boolean | null;
  dnssecStatus: string;
  cloudflareStatus: string;
  dnsStatus: string;
  sslStatus: string;
  overallStatus: DomainOverallStatus;
  nameservers: string[];
  vercelMappingCount: number;
  vercelProjects: string[];
  subdomainCount: number;
  lastSyncedAt: string | null;
}

export interface DomainDetailDto extends DomainListItem {
  cloudflareZone: {
    id: string;
    cfZoneId: string;
    cfAccountId: string;
    zoneStatus: string;
    assignedNameservers: string[];
    originalNameservers: string[];
    sslMode: string;
    edgeCertStatus: string;
    dnssecEnabled: boolean;
  } | null;
  nameserverSources: Array<{
    source: string;
    nameservers: string[];
    verifiedAt: string | null;
  }>;
  dnsRecords: Array<{
    id: string;
    sourceProvider: string;
    recordType: string;
    name: string;
    content: string;
    ttl: number;
    priority: number | null;
    proxied: boolean;
    proxyEligible: boolean;
    isCriticalEmailOrVerify: boolean;
  }>;
  vercelMappings: Array<{
    id: string;
    attachedHostname: string;
    projectId: string;
    projectName: string;
    teamName: string | null;
    vercelVerified: boolean;
    dnsConfigured: boolean;
    misconfigured: boolean;
    sslStatus: string;
    verificationChallenges: Array<{
      type: string;
      domain: string;
      value: string;
      reason?: string;
    }>;
  }>;
  subdomains: Array<{
    id: string;
    label: string;
    fqdn: string;
    targetType: string;
    targetValue: string;
    vercelProjectName: string | null;
    status: string;
    sslStatus: string;
  }>;
  recentJobs: Array<{
    id: string;
    jobType: string;
    state: string;
    currentStep: string;
    totalSteps: number;
    approvalRequired: boolean;
    errorMessage: string | null;
    createdAt: string;
    updatedAt: string;
  }>;
}

export function isCriticalDnsRecord(record: {
  type: string;
  name: string;
  content: string;
}): boolean {
  const type = record.type.toUpperCase();
  const content = record.content.toLowerCase();
  const name = record.name.toLowerCase();
  if (type === "MX" || type === "SRV" || type === "CAA") return true;
  if (type === "TXT") {
    if (
      content.includes("v=spf1") ||
      content.includes("v=dmarc1") ||
      content.includes("v=dkim1") ||
      content.includes("verification") ||
      content.includes("vc-domain-verify") ||
      name.includes("_domainkey") ||
      name.includes("_dmarc") ||
      name.includes("_vercel") ||
      name.includes("_acme-challenge")
    ) {
      return true;
    }
  }
  return false;
}

function deriveApexFromHost(host: string): string {
  const clean = normalizeDomainFqdn(host);
  const parts = clean.split(".");
  if (parts.length <= 2) return clean;
  // Preserve multi-part ccTLD pattern conservatively if second-level is known short suffix
  const sld = parts[parts.length - 2] ?? "";
  if (["co", "com", "org", "net", "edu", "gov"].includes(sld) && parts.length >= 3) {
    return parts.slice(-3).join(".");
  }
  return parts.slice(-2).join(".");
}

function computeOverallDomainStatus(input: {
  cloudflareStatus: string;
  dnsStatus: string;
  sslStatus: string;
  hasVercelMapping: boolean;
  allVercelReady: boolean;
}): DomainOverallStatus {
  if (input.cloudflareStatus === "error" || input.dnsStatus === "error") {
    return "degraded";
  }
  if (
    input.cloudflareStatus === "active" &&
    input.hasVercelMapping &&
    input.allVercelReady &&
    input.sslStatus === "active"
  ) {
    return "connected";
  }
  if (input.cloudflareStatus === "active") {
    return "protected";
  }
  if (input.cloudflareStatus === "pending_ns" || input.dnsStatus === "pending") {
    return "configuring";
  }
  return "discovered";
}

async function upsertCanonicalDomain(
  workspaceId: string,
  fqdn: string,
): Promise<typeof domains.$inferSelect> {
  const db = await getDb();
  const normalized = normalizeDomainFqdn(fqdn);
  const [existing] = await db
    .select()
    .from(domains)
    .where(and(eq(domains.workspaceId, workspaceId), eq(domains.fqdn, normalized)))
    .limit(1);

  if (existing) {
    return existing;
  }

  const [created] = await db
    .insert(domains)
    .values({
      id: deterministicUuid("domain", workspaceId, normalized),
      workspaceId,
      fqdn: normalized,
      unicodeName: normalized,
      lastSyncedAt: new Date(),
    })
    .returning();

  return created!;
}

async function replaceSyncedDnsRecords(options: {
  workspaceId: string;
  domainId: string;
  cloudflareZoneId: string | null;
  sourceProvider: ProviderType;
  records: DiscoveredDnsRecord[];
}): Promise<void> {
  const db = await getDb();
  await db
    .delete(dnsRecords)
    .where(
      and(
        eq(dnsRecords.workspaceId, options.workspaceId),
        eq(dnsRecords.domainId, options.domainId),
        eq(dnsRecords.sourceProvider, options.sourceProvider),
      ),
    );

  if (options.records.length === 0) return;
  const now = new Date();
  await db.insert(dnsRecords).values(
    options.records.map((r) => ({
      workspaceId: options.workspaceId,
      domainId: options.domainId,
      cloudflareZoneId: options.cloudflareZoneId,
      sourceProvider: options.sourceProvider,
      externalRecordId: r.externalRecordId,
      recordType: r.type,
      name: r.name.toLowerCase(),
      content: r.content,
      ttl: r.ttl,
      priority: r.priority,
      proxied: r.proxied,
      proxyEligible: isCloudflareProxyEligible({
        type: r.type,
        name: r.name,
        content: r.content,
      }),
      isCriticalEmailOrVerify: isCriticalDnsRecord({
        type: r.type,
        name: r.name,
        content: r.content,
      }),
      lastSyncedAt: now,
    })),
  );
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIdx = 0;

  async function runWorker() {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await worker(items[idx]!);
    }
  }

  const count = Math.min(concurrency, Math.max(items.length, 1));
  await Promise.all(Array.from({ length: count }, () => runWorker()));
  return results;
}

export async function syncWorkspaceInfrastructure(options: {
  workspaceId: string;
  actorUserId: string;
  ipAddress: string | null;
  userAgent: string | null;
}): Promise<{
  syncedConnections: number;
  discoveredDomains: number;
  errors: Array<{ provider: string; message: string }>;
}> {
  const db = await getDb();
  const connections = await db
    .select()
    .from(providerConnections)
    .where(eq(providerConnections.workspaceId, options.workspaceId));

  const errors: Array<{ provider: string; message: string }> = [];
  const touchedDomainIds = new Set<string>();
  let syncedConnections = 0;

  // Remove any legacy shared-platform domains (e.g. vercel.app) and load explicitly manually added domains
  const [existingRowsBeforeSync, manualAddEvents] = await Promise.all([
    db
      .select({ id: domains.id, fqdn: domains.fqdn })
      .from(domains)
      .where(eq(domains.workspaceId, options.workspaceId)),
    db
      .select({ resourceId: auditEvents.resourceId })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.workspaceId, options.workspaceId),
          eq(auditEvents.action, "domain.added_manual"),
        ),
      ),
  ]);

  const knownOwnedApexes = new Set<string>();
  for (const ev of manualAddEvents) {
    if (ev.resourceId && !isSharedPlatformDomain(ev.resourceId)) {
      knownOwnedApexes.add(normalizeDomainFqdn(ev.resourceId));
    }
  }
  for (const row of existingRowsBeforeSync) {
    if (isSharedPlatformDomain(row.fqdn)) {
      await db.delete(domains).where(eq(domains.id, row.id));
    }
  }

  // 1. Sync Registrars (GoDaddy, Namecheap, Name.com)
  for (const conn of connections) {
    if (
      conn.status === "disconnected" ||
      !["godaddy", "namecheap", "namecom"].includes(conn.provider)
    ) {
      continue;
    }

    try {
      const { credentials } = await loadDecryptedProviderConnection(
        options.workspaceId,
        conn.id,
      );
      const regDomains = await fetchRegistrarDomains(options.workspaceId, credentials);

      for (const item of regDomains) {
        if (isSharedPlatformDomain(item.fqdn)) continue;
        knownOwnedApexes.add(normalizeDomainFqdn(item.fqdn));
        const canonical = await upsertCanonicalDomain(options.workspaceId, item.fqdn);
        touchedDomainIds.add(canonical.id);

        await db
          .update(domains)
          .set({
            registrarProvider: conn.provider,
            registrarConnectionId: conn.id,
            externalDomainId: item.externalDomainId,
            registrationStatus: item.status,
            expiresAt: item.expiresAt,
            autoRenew: item.autoRenew,
            transferLocked: item.transferLocked,
            privacyEnabled: item.privacyEnabled,
            dnssecStatus:
              item.dnssecEnabled === true
                ? "signed_external"
                : item.dnssecEnabled === false
                  ? "unsigned"
                  : canonical.dnssecStatus,
            lastSyncedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(domains.id, canonical.id));

        await db
          .insert(domainOwnershipLinks)
          .values({
            workspaceId: options.workspaceId,
            domainId: canonical.id,
            connectionId: conn.id,
            role: "registrar",
            externalRef: item.externalDomainId,
          })
          .onConflictDoUpdate({
            target: [
              domainOwnershipLinks.domainId,
              domainOwnershipLinks.connectionId,
              domainOwnershipLinks.role,
            ],
            set: {
              externalRef: item.externalDomainId,
              lastSeenAt: new Date(),
            },
          });

        if (item.nameservers.length > 0) {
          await db
            .insert(nameserverConfigurations)
            .values({
              workspaceId: options.workspaceId,
              domainId: canonical.id,
              source: "registrar",
              nameserversJson: item.nameservers,
              verifiedAt: new Date(),
            })
            .onConflictDoUpdate({
              target: [
                nameserverConfigurations.domainId,
                nameserverConfigurations.source,
              ],
              set: {
                nameserversJson: item.nameservers,
                verifiedAt: new Date(),
              },
            });
        }

        if (item.usesRegistrarDns) {
          const recs = await fetchRegistrarDnsRecords(
            options.workspaceId,
            credentials,
            item.fqdn,
          ).catch(() => []);
          await replaceSyncedDnsRecords({
            workspaceId: options.workspaceId,
            domainId: canonical.id,
            cloudflareZoneId: null,
            sourceProvider: conn.provider,
            records: recs,
          });
        }
      }

      await db
        .update(providerConnections)
        .set({ lastSyncedAt: new Date(), updatedAt: new Date() })
        .where(eq(providerConnections.id, conn.id));
      syncedConnections++;
    } catch (err) {
      errors.push({
        provider: conn.provider,
        message: err instanceof Error ? err.message : "Registrar sync failed.",
      });
    }
  }

  // 2. Sync Cloudflare Zones & DNS Records (deduplicating onto existing canonical domains)
  for (const conn of connections) {
    if (conn.status === "disconnected" || conn.provider !== "cloudflare") continue;
    try {
      const { credentials } = await loadDecryptedProviderConnection(
        options.workspaceId,
        conn.id,
      );
      if (credentials.provider !== "cloudflare") continue;

      const zones = await fetchCloudflareZones(options.workspaceId, credentials);
      const zoneRecordsList = await mapWithConcurrency(zones, 6, async (z) => ({
        zone: z,
        records: await fetchCloudflareRecords(
          options.workspaceId,
          credentials,
          z.cfZoneId,
        ).catch(() => [] as DiscoveredDnsRecord[]),
      }));

      for (const { zone: z, records: cfRecords } of zoneRecordsList) {
        if (isSharedPlatformDomain(z.name)) continue;
        knownOwnedApexes.add(normalizeDomainFqdn(z.name));
        const canonical = await upsertCanonicalDomain(options.workspaceId, z.name);
        touchedDomainIds.add(canonical.id);

        const [cfZoneRow] = await db
          .insert(cloudflareZones)
          .values({
            id: deterministicUuid("cf_zone", canonical.id),
            workspaceId: options.workspaceId,
            domainId: canonical.id,
            connectionId: conn.id,
            cfZoneId: z.cfZoneId,
            cfAccountId: z.cfAccountId,
            planName: z.planName,
            zoneStatus: z.status,
            assignedNameserversJson: z.nameServers,
            originalNameserversJson: z.originalNameServers,
            edgeCertStatus: z.status === "active" ? "active" : "pending",
            lastCheckedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: [cloudflareZones.domainId],
            set: {
              connectionId: conn.id,
              cfZoneId: z.cfZoneId,
              cfAccountId: z.cfAccountId,
              planName: z.planName,
              zoneStatus: z.status,
              assignedNameserversJson: z.nameServers,
              edgeCertStatus: z.status === "active" ? "active" : "pending",
              lastCheckedAt: new Date(),
              updatedAt: new Date(),
            },
          })
          .returning();

        await db
          .insert(domainOwnershipLinks)
          .values({
            workspaceId: options.workspaceId,
            domainId: canonical.id,
            connectionId: conn.id,
            role: "dns_host",
            externalRef: z.cfZoneId,
          })
          .onConflictDoUpdate({
            target: [
              domainOwnershipLinks.domainId,
              domainOwnershipLinks.connectionId,
              domainOwnershipLinks.role,
            ],
            set: { externalRef: z.cfZoneId, lastSeenAt: new Date() },
          });

        await db
          .insert(nameserverConfigurations)
          .values({
            workspaceId: options.workspaceId,
            domainId: canonical.id,
            source: "cloudflare_assigned",
            nameserversJson: z.nameServers,
            verifiedAt: z.status === "active" ? new Date() : null,
          })
          .onConflictDoUpdate({
            target: [
              nameserverConfigurations.domainId,
              nameserverConfigurations.source,
            ],
            set: {
              nameserversJson: z.nameServers,
              verifiedAt: z.status === "active" ? new Date() : null,
            },
          });

        await replaceSyncedDnsRecords({
          workspaceId: options.workspaceId,
          domainId: canonical.id,
          cloudflareZoneId: cfZoneRow?.id ?? null,
          sourceProvider: "cloudflare",
          records: cfRecords,
        });

        await db
          .update(domains)
          .set({
            cloudflareStatus: z.status === "active" ? "active" : "pending_ns",
            dnsStatus: z.status === "active" ? "verified" : "pending",
            sslStatus: z.status === "active" ? "active" : "pending",
            lastSyncedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(domains.id, canonical.id));
      }

      // Also discover any Cloudflare Registrar domains that may not have an active zone yet
      const cfAccountId =
        conn.externalAccountId || credentials.accountId || zones[0]?.cfAccountId;
      if (cfAccountId) {
        const cfRegDomains = await fetchCloudflareRegistrarDomains(
          options.workspaceId,
          credentials,
          cfAccountId,
        );
        for (const regDom of cfRegDomains) {
          if (isSharedPlatformDomain(regDom.fqdn)) continue;
          knownOwnedApexes.add(normalizeDomainFqdn(regDom.fqdn));
          const canonical = await upsertCanonicalDomain(options.workspaceId, regDom.fqdn);
          touchedDomainIds.add(canonical.id);
          await db
            .update(domains)
            .set({
              expiresAt: regDom.expiresAt ?? canonical.expiresAt,
              autoRenew: regDom.autoRenew ?? canonical.autoRenew,
              lastSyncedAt: new Date(),
              updatedAt: new Date(),
            })
            .where(eq(domains.id, canonical.id));
        }
      }

      await db
        .update(providerConnections)
        .set({ lastSyncedAt: new Date(), updatedAt: new Date() })
        .where(eq(providerConnections.id, conn.id));
      syncedConnections++;
    } catch (err) {
      errors.push({
        provider: "cloudflare",
        message: err instanceof Error ? err.message : "Cloudflare sync failed.",
      });
    }
  }

  // 3. Sync Vercel Teams, Projects & Attached Domains
  for (const conn of connections) {
    if (conn.status === "disconnected" || conn.provider !== "vercel") continue;
    try {
      const { credentials } = await loadDecryptedProviderConnection(
        options.workspaceId,
        conn.id,
      );
      if (credentials.provider !== "vercel") continue;

      const teams = await fetchVercelTeams(options.workspaceId, credentials);
      const teamRowMap = new Map<string, string>();
      for (const t of teams) {
        const [teamRow] = await db
          .insert(vercelTeams)
          .values({
            workspaceId: options.workspaceId,
            connectionId: conn.id,
            vercelTeamId: t.vercelTeamId,
            slug: t.slug,
            name: t.name,
          })
          .onConflictDoUpdate({
            target: [vercelTeams.connectionId, vercelTeams.vercelTeamId],
            set: { slug: t.slug, name: t.name, updatedAt: new Date() },
          })
          .returning();
        if (teamRow) teamRowMap.set(t.vercelTeamId, teamRow.id);
      }

      const scopes: Array<{ teamId: string | null }> = [
        { teamId: null },
        ...teams.map((t) => ({ teamId: t.vercelTeamId })),
      ];

      for (const scope of scopes) {
        const [projects, accountDomains] = await Promise.all([
          fetchVercelProjects(options.workspaceId, credentials, scope.teamId),
          fetchVercelAccountDomains(options.workspaceId, credentials, scope.teamId),
        ]);

        for (const accDom of accountDomains) {
          if (isSharedPlatformDomain(accDom.name)) continue;
          // Only auto-add Vercel account domains that are purchased on Vercel (expiresAt set)
          // or already known from a registrar / Cloudflare zone so unpurchased external test domains never pollute the list.
          if (!accDom.expiresAt && !knownOwnedApexes.has(accDom.name)) {
            continue;
          }
          knownOwnedApexes.add(accDom.name);
          const canonical = await upsertCanonicalDomain(options.workspaceId, accDom.name);
          touchedDomainIds.add(canonical.id);
          if (accDom.expiresAt && !canonical.expiresAt) {
            await db
              .update(domains)
              .set({ expiresAt: accDom.expiresAt, updatedAt: new Date() })
              .where(eq(domains.id, canonical.id));
          }
          await db
            .insert(domainOwnershipLinks)
            .values({
              workspaceId: options.workspaceId,
              domainId: canonical.id,
              connectionId: conn.id,
              role: "deployment_target",
              externalRef: accDom.name,
            })
            .onConflictDoUpdate({
              target: [
                domainOwnershipLinks.domainId,
                domainOwnershipLinks.connectionId,
                domainOwnershipLinks.role,
              ],
              set: { externalRef: accDom.name, lastSeenAt: new Date() },
            });
        }

        const projectAttachments = await mapWithConcurrency(
          projects,
          6,
          async (p) => ({
            project: p,
            attached: await fetchVercelProjectDomains(
              options.workspaceId,
              credentials,
              p.externalProjectId,
              scope.teamId,
            ).catch(() => []),
          }),
        );

        const uniqueHostnames = Array.from(
          new Set(
            projectAttachments.flatMap(({ attached }) =>
              attached.map((a) => normalizeDomainFqdn(a.name)),
            ),
          ),
        );
        const cfgEntries = await mapWithConcurrency(
          uniqueHostnames,
          6,
          async (host) =>
            [
              host,
              await fetchVercelDomainDnsConfig(
                options.workspaceId,
                credentials,
                host,
                scope.teamId,
              ).catch(() => null),
            ] as const,
        );
        const cfgByHost = new Map(cfgEntries);

        for (const { project: p, attached } of projectAttachments) {
          const [projRow] = await db
            .insert(vercelProjects)
            .values({
              id: deterministicUuid("vercel_project", conn.id, p.externalProjectId),
              workspaceId: options.workspaceId,
              connectionId: conn.id,
              vercelTeamId: p.vercelTeamId
                ? (teamRowMap.get(p.vercelTeamId) ?? null)
                : null,
              externalProjectId: p.externalProjectId,
              name: p.name,
              framework: p.framework,
              productionUrl: p.productionUrl,
              lastSyncedAt: new Date(),
            })
            .onConflictDoUpdate({
              target: [vercelProjects.connectionId, vercelProjects.externalProjectId],
              set: {
                name: p.name,
                framework: p.framework,
                productionUrl: p.productionUrl,
                lastSyncedAt: new Date(),
                updatedAt: new Date(),
              },
            })
            .returning();

          if (!projRow) continue;

          for (const att of attached) {
            const rawHost = normalizeDomainFqdn(att.name);
            const apex = normalizeDomainFqdn(att.apexName || deriveApexFromHost(rawHost));
            if (isSharedPlatformDomain(rawHost) || isSharedPlatformDomain(apex)) {
              continue;
            }
            // Only map Vercel projects onto domains owned in a Registrar, Cloudflare Zone, or manually added by the user.
            // Never turn unpurchased external Vercel project bindings into owned domains.
            if (!knownOwnedApexes.has(apex)) {
              continue;
            }
            const canonical = await upsertCanonicalDomain(options.workspaceId, apex);
            touchedDomainIds.add(canonical.id);

            await db
              .insert(domainOwnershipLinks)
              .values({
                workspaceId: options.workspaceId,
                domainId: canonical.id,
                connectionId: conn.id,
                role: "deployment_target",
                externalRef: att.name,
              })
              .onConflictDoUpdate({
                target: [
                  domainOwnershipLinks.domainId,
                  domainOwnershipLinks.connectionId,
                  domainOwnershipLinks.role,
                ],
                set: { externalRef: att.name, lastSeenAt: new Date() },
              });

            const cfg = cfgByHost.get(normalizeDomainFqdn(att.name)) ?? null;

            const isApexOrWww = att.name === apex || att.name === `www.${apex}`;
            if (isApexOrWww) {
              await db
                .insert(domainProjectMappings)
                .values({
                  workspaceId: options.workspaceId,
                  domainId: canonical.id,
                  vercelProjectId: projRow.id,
                  attachedHostname: att.name,
                  redirectToHostname: att.redirect,
                  redirectStatusCode: att.redirectStatusCode,
                  vercelVerified: att.verified,
                  verificationChallengesJson: att.verification ?? [],
                  recommendedDnsJson: cfg
                    ? {
                        recommendedIPv4: cfg.recommendedIPv4,
                        recommendedCNAME: cfg.recommendedCNAME,
                        configuredBy: cfg.configuredBy,
                      }
                    : {},
                  dnsConfigured: cfg ? !cfg.misconfigured : false,
                  misconfigured: cfg ? cfg.misconfigured : true,
                  sslStatus:
                    att.verified && cfg && !cfg.misconfigured ? "active" : "pending",
                  lastVerifiedAt: new Date(),
                })
                .onConflictDoUpdate({
                  target: [
                    domainProjectMappings.workspaceId,
                    domainProjectMappings.attachedHostname,
                  ],
                  set: {
                    vercelProjectId: projRow.id,
                    vercelVerified: att.verified,
                    verificationChallengesJson: att.verification ?? [],
                    dnsConfigured: cfg ? !cfg.misconfigured : false,
                    misconfigured: cfg ? cfg.misconfigured : true,
                    sslStatus:
                      att.verified && cfg && !cfg.misconfigured ? "active" : "pending",
                    lastVerifiedAt: new Date(),
                    updatedAt: new Date(),
                  },
                });
            } else {
              const label = att.name.slice(0, att.name.length - apex.length - 1);
              const cnameVal =
                cfg?.recommendedCNAME?.[0]?.value ?? "cname.vercel-dns.com";
              await db
                .insert(subdomains)
                .values({
                  workspaceId: options.workspaceId,
                  domainId: canonical.id,
                  label,
                  fqdn: att.name,
                  vercelProjectId: projRow.id,
                  targetType: "CNAME",
                  targetValue: cnameVal,
                  vercelVerified: att.verified,
                  dnsVerified: cfg ? !cfg.misconfigured : false,
                  sslStatus:
                    att.verified && cfg && !cfg.misconfigured ? "active" : "pending",
                  status:
                    att.verified && cfg && !cfg.misconfigured ? "active" : "verifying",
                  createdByUserId: options.actorUserId,
                })
                .onConflictDoUpdate({
                  target: [subdomains.workspaceId, subdomains.fqdn],
                  set: {
                    vercelProjectId: projRow.id,
                    vercelVerified: att.verified,
                    dnsVerified: cfg ? !cfg.misconfigured : false,
                    sslStatus:
                      att.verified && cfg && !cfg.misconfigured ? "active" : "pending",
                    status:
                      att.verified && cfg && !cfg.misconfigured ? "active" : "verifying",
                    updatedAt: new Date(),
                  },
                });
            }
          }
        }
      }

      await db
        .update(providerConnections)
        .set({ lastSyncedAt: new Date(), updatedAt: new Date() })
        .where(eq(providerConnections.id, conn.id));
      syncedConnections++;
    } catch (err) {
      errors.push({
        provider: "vercel",
        message: err instanceof Error ? err.message : "Vercel sync failed.",
      });
    }
  }

  // 4. Prune legacy orphaned Vercel-only unpurchased domains safely when sync succeeded cleanly,
  //    then recompute unified overallStatus for all remaining owned workspace domains
  const allDomainsBeforePrune = await db
    .select()
    .from(domains)
    .where(eq(domains.workspaceId, options.workspaceId));

  const allDomains: Array<typeof domains.$inferSelect> = [];
  for (const dom of allDomainsBeforePrune) {
    if (
      errors.length === 0 &&
      dom.registrarProvider === "external_unconnected" &&
      !dom.registrarConnectionId &&
      !knownOwnedApexes.has(dom.fqdn)
    ) {
      await db.delete(domains).where(eq(domains.id, dom.id));
      continue;
    }
    allDomains.push(dom);
  }

  for (const dom of allDomains) {
    const mappings = await db
      .select()
      .from(domainProjectMappings)
      .where(eq(domainProjectMappings.domainId, dom.id));
    const hasVercelMapping = mappings.length > 0;
    const allVercelReady =
      hasVercelMapping && mappings.every((m) => m.vercelVerified && !m.misconfigured);
    const overallStatus = computeOverallDomainStatus({
      cloudflareStatus: dom.cloudflareStatus,
      dnsStatus: dom.dnsStatus,
      sslStatus: dom.sslStatus,
      hasVercelMapping,
      allVercelReady,
    });
    if (overallStatus !== dom.overallStatus) {
      await db
        .update(domains)
        .set({ overallStatus, updatedAt: new Date() })
        .where(eq(domains.id, dom.id));
    }
  }

  await recordAuditEvent({
    workspaceId: options.workspaceId,
    actorUserId: options.actorUserId,
    action: "domains.synced",
    resourceType: "workspace",
    resourceId: options.workspaceId,
    outcome: errors.length === 0 ? "success" : "failure",
    ipAddress: options.ipAddress,
    userAgent: options.userAgent,
    metadata: {
      syncedConnections,
      discoveredDomains: allDomains.length,
      errorCount: errors.length,
    },
  });

  return {
    syncedConnections,
    discoveredDomains: allDomains.length,
    errors,
  };
}

export async function addManualDomainToWorkspace(options: {
  workspaceId: string;
  fqdn: string;
  registrarHint?: string;
  actorUserId: string;
  ipAddress: string | null;
  userAgent: string | null;
}): Promise<DomainListItem> {
  const normalized = normalizeDomainFqdn(options.fqdn);
  const db = await getDb();
  const [existing] = await db
    .select()
    .from(domains)
    .where(
      and(eq(domains.workspaceId, options.workspaceId), eq(domains.fqdn, normalized)),
    )
    .limit(1);

  if (existing) {
    throw new Error(`Domain ${normalized} already exists in this workspace.`);
  }

  // Probe connected API registrars first so GoDaddy / Name.com / Namecheap domains auto-link immediately
  const activeConns = await db
    .select()
    .from(providerConnections)
    .where(eq(providerConnections.workspaceId, options.workspaceId));

  let matchedConn: typeof providerConnections.$inferSelect | null = null;
  let matchedItem:
    | {
        externalDomainId: string | null;
        status: string;
        expiresAt: Date | null;
        autoRenew: boolean | null;
        transferLocked: boolean | null;
        privacyEnabled: boolean | null;
        nameservers: string[];
      }
    | null = null;

  for (const conn of activeConns) {
    if (
      conn.status === "disconnected" ||
      !["godaddy", "namecom", "namecheap"].includes(conn.provider)
    ) {
      continue;
    }
    try {
      const { credentials } = await loadDecryptedProviderConnection(
        options.workspaceId,
        conn.id,
      );
      const regDomains = await fetchRegistrarDomains(options.workspaceId, credentials);
      const found = regDomains.find((d) => normalizeDomainFqdn(d.fqdn) === normalized);
      if (found) {
        matchedConn = conn;
        matchedItem = found;
        break;
      }
    } catch {
      // Non-fatal: fall through to manual / RDAP detection
    }
  }

  let registrarProvider: ProviderType | "external_unconnected" = "external_unconnected";
  if (matchedConn) {
    registrarProvider = matchedConn.provider;
  } else {
    const parsedHint =
      normalizeRegistrarSlug(options.registrarHint) ??
      (await detectRegistrarViaRdap(normalized));
    if (
      parsedHint &&
      (parsedHint.slug === "godaddy" ||
        parsedHint.slug === "namecheap" ||
        parsedHint.slug === "namecom")
    ) {
      registrarProvider = parsedHint.slug;
    }
  }

  const [created] = await db
    .insert(domains)
    .values({
      id: deterministicUuid("domain", options.workspaceId, normalized),
      workspaceId: options.workspaceId,
      fqdn: normalized,
      unicodeName: normalized,
      registrarProvider,
      registrarConnectionId: matchedConn?.id ?? null,
      externalDomainId: matchedItem?.externalDomainId ?? null,
      registrationStatus: matchedItem?.status ?? "active",
      expiresAt: matchedItem?.expiresAt ?? null,
      autoRenew: matchedItem?.autoRenew ?? null,
      transferLocked: matchedItem?.transferLocked ?? null,
      privacyEnabled: matchedItem?.privacyEnabled ?? null,
      overallStatus: matchedConn ? "discovered" : "action_required",
      lastSyncedAt: new Date(),
    })
    .returning();

  if (matchedConn && created) {
    await db
      .insert(domainOwnershipLinks)
      .values({
        workspaceId: options.workspaceId,
        domainId: created.id,
        connectionId: matchedConn.id,
        role: "registrar",
        externalRef: matchedItem?.externalDomainId ?? null,
      })
      .onConflictDoNothing();

    if (matchedItem && matchedItem.nameservers.length > 0) {
      await db
        .insert(nameserverConfigurations)
        .values({
          workspaceId: options.workspaceId,
          domainId: created.id,
          source: "registrar",
          nameserversJson: matchedItem.nameservers,
          verifiedAt: new Date(),
        })
        .onConflictDoNothing();
    }
  }

  await recordAuditEvent({
    workspaceId: options.workspaceId,
    actorUserId: options.actorUserId,
    action: "domain.added_manual",
    resourceType: "domain",
    resourceId: normalized,
    outcome: "success",
    ipAddress: options.ipAddress,
    userAgent: options.userAgent,
    metadata: {
      registrarProvider,
      autoLinkedConnectionId: matchedConn?.id ?? null,
    },
  });

  const list = await listWorkspaceDomains(options.workspaceId, { q: normalized });
  return list.find((d) => d.id === created!.id)!;
}

export async function ensureWorkspaceDomainsHydrated(options: {
  workspaceId: string;
  actorUserId: string;
  ipAddress: string | null;
  userAgent: string | null;
}): Promise<void> {
  const db = await getDb();
  const [existingDom, conns] = await Promise.all([
    db
      .select({ id: domains.id })
      .from(domains)
      .where(eq(domains.workspaceId, options.workspaceId))
      .limit(1),
    db
      .select({
        id: providerConnections.id,
        provider: providerConnections.provider,
        status: providerConnections.status,
      })
      .from(providerConnections)
      .where(eq(providerConnections.workspaceId, options.workspaceId)),
  ]);

  const activeConns = conns.filter((c) => c.status !== "disconnected");
  if (activeConns.length === 0) return;

  let needsVercelProjects = false;
  if (activeConns.some((c) => c.provider === "vercel")) {
    const [existingProj] = await db
      .select({ id: vercelProjects.id })
      .from(vercelProjects)
      .where(eq(vercelProjects.workspaceId, options.workspaceId))
      .limit(1);
    needsVercelProjects = !existingProj;
  }

  if (existingDom.length > 0 && !needsVercelProjects) return;

  await syncWorkspaceInfrastructure(options).catch(() => undefined);
}

/**
 * Ensures serverless containers always reflect fresh live provider state when data is missing or stale (>15s).
 */
export async function syncWorkspaceIfLiveStale(options: {
  workspaceId: string;
  actorUserId: string;
  ipAddress: string | null;
  userAgent: string | null;
  forceIfEmpty: boolean;
}): Promise<Array<{ provider: string; message: string }>> {
  const db = await getDb();
  const conns = await db
    .select({
      status: providerConnections.status,
      lastSyncedAt: providerConnections.lastSyncedAt,
    })
    .from(providerConnections)
    .where(eq(providerConnections.workspaceId, options.workspaceId));

  const activeConns = conns.filter((c) => c.status !== "disconnected");
  if (activeConns.length === 0) return [];

  const isLiveMode = process.env.DOMYN_PROVIDER_MODE === "live";
  const nowMs = Date.now();
  const staleLive =
    isLiveMode &&
    activeConns.some(
      (c) => !c.lastSyncedAt || nowMs - c.lastSyncedAt.getTime() > 15_000,
    );

  if (!options.forceIfEmpty && !staleLive) return [];

  const result = await syncWorkspaceInfrastructure({
    workspaceId: options.workspaceId,
    actorUserId: options.actorUserId,
    ipAddress: options.ipAddress,
    userAgent: options.userAgent,
  });
  return result.errors;
}

export async function deleteWorkspaceDomain(options: {
  workspaceId: string;
  domainId: string;
  actorUserId: string;
  ipAddress: string | null;
  userAgent: string | null;
}): Promise<{ deletedFqdn: string }> {
  const db = await getDb();
  const [dom] = await db
    .select()
    .from(domains)
    .where(
      and(
        eq(domains.id, options.domainId),
        eq(domains.workspaceId, options.workspaceId),
      ),
    )
    .limit(1);

  if (!dom) {
    throw new Error("Domain not found in workspace.");
  }

  await db.delete(domains).where(eq(domains.id, dom.id));
  await recordAuditEvent({
    workspaceId: options.workspaceId,
    actorUserId: options.actorUserId,
    action: "domain.removed",
    resourceType: "domain",
    resourceId: dom.fqdn,
    outcome: "success",
    ipAddress: options.ipAddress,
    userAgent: options.userAgent,
  });
  return { deletedFqdn: dom.fqdn };
}

export async function listWorkspaceDomains(
  workspaceId: string,
  filters: {
    q?: string;
    registrar?: string;
    status?: string;
    sort?: "fqdn" | "expiresAt" | "status" | "updatedAt";
  } = {},
): Promise<DomainListItem[]> {
  const db = await getDb();
  const orderCol =
    filters.sort === "expiresAt"
      ? asc(domains.expiresAt)
      : filters.sort === "status"
        ? asc(domains.overallStatus)
        : filters.sort === "updatedAt"
          ? desc(domains.updatedAt)
          : asc(domains.fqdn);

  const [domRows, nsRows, mapRows, subRows] = await Promise.all([
    db.select().from(domains).where(eq(domains.workspaceId, workspaceId)).orderBy(orderCol),
    db
      .select()
      .from(nameserverConfigurations)
      .where(eq(nameserverConfigurations.workspaceId, workspaceId)),
    db
      .select({
        domainId: domainProjectMappings.domainId,
        projectName: vercelProjects.name,
      })
      .from(domainProjectMappings)
      .innerJoin(
        vercelProjects,
        eq(domainProjectMappings.vercelProjectId, vercelProjects.id),
      )
      .where(eq(domainProjectMappings.workspaceId, workspaceId)),
    db
      .select({ domainId: subdomains.domainId })
      .from(subdomains)
      .where(eq(subdomains.workspaceId, workspaceId)),
  ]);

  const NS_PRIORITY: Record<string, number> = {
    authoritative_dns: 3,
    registrar: 2,
    cloudflare_assigned: 1,
  };
  const nsBestRank = new Map<string, number>();
  const nsMap = new Map<string, string[]>();
  for (const ns of nsRows) {
    const rank = NS_PRIORITY[ns.source] ?? 0;
    const prevRank = nsBestRank.get(ns.domainId) ?? -1;
    if (rank > prevRank && ns.nameserversJson.length > 0) {
      nsBestRank.set(ns.domainId, rank);
      nsMap.set(ns.domainId, ns.nameserversJson);
    }
  }

  const projectMap = new Map<string, Set<string>>();
  for (const m of mapRows) {
    if (!projectMap.has(m.domainId)) projectMap.set(m.domainId, new Set());
    projectMap.get(m.domainId)!.add(m.projectName);
  }

  const subCountMap = new Map<string, number>();
  for (const s of subRows) {
    subCountMap.set(s.domainId, (subCountMap.get(s.domainId) ?? 0) + 1);
  }

  const query = filters.q?.trim().toLowerCase() ?? "";
  return domRows
    .map((d): DomainListItem => {
      const projects = Array.from(projectMap.get(d.id) ?? []).sort();
      return {
        id: d.id,
        fqdn: d.fqdn,
        unicodeName: d.unicodeName,
        registrarProvider: d.registrarProvider,
        registrationStatus: d.registrationStatus,
        expiresAt: d.expiresAt ? d.expiresAt.toISOString() : null,
        autoRenew: d.autoRenew,
        transferLocked: d.transferLocked,
        dnssecStatus: d.dnssecStatus,
        cloudflareStatus: d.cloudflareStatus,
        dnsStatus: d.dnsStatus,
        sslStatus: d.sslStatus,
        overallStatus: d.overallStatus,
        nameservers: nsMap.get(d.id) ?? [],
        vercelMappingCount: projects.length,
        vercelProjects: projects,
        subdomainCount: subCountMap.get(d.id) ?? 0,
        lastSyncedAt: d.lastSyncedAt ? d.lastSyncedAt.toISOString() : null,
      };
    })
    .filter((item) => {
      if (query && !item.fqdn.includes(query)) return false;
      if (
        filters.registrar &&
        filters.registrar !== "all" &&
        item.registrarProvider !== filters.registrar
      ) {
        return false;
      }
      if (
        filters.status &&
        filters.status !== "all" &&
        item.overallStatus !== filters.status
      ) {
        return false;
      }
      return true;
    });
}

export async function getWorkspaceDomainDetail(
  workspaceId: string,
  domainId: string,
): Promise<DomainDetailDto | null> {
  const db = await getDb();
  const [dom] = await db
    .select()
    .from(domains)
    .where(and(eq(domains.id, domainId), eq(domains.workspaceId, workspaceId)))
    .limit(1);

  if (!dom) return null;

  const [cfZone, nsRows, recRows, mapRows, subRows, jobRows] = await Promise.all([
    db
      .select()
      .from(cloudflareZones)
      .where(eq(cloudflareZones.domainId, dom.id))
      .limit(1),
    db
      .select()
      .from(nameserverConfigurations)
      .where(eq(nameserverConfigurations.domainId, dom.id)),
    db
      .select()
      .from(dnsRecords)
      .where(eq(dnsRecords.domainId, dom.id))
      .orderBy(asc(dnsRecords.recordType), asc(dnsRecords.name)),
    db
      .select({
        mapping: domainProjectMappings,
        projectName: vercelProjects.name,
        teamName: vercelTeams.name,
      })
      .from(domainProjectMappings)
      .innerJoin(
        vercelProjects,
        eq(domainProjectMappings.vercelProjectId, vercelProjects.id),
      )
      .leftJoin(vercelTeams, eq(vercelProjects.vercelTeamId, vercelTeams.id))
      .where(eq(domainProjectMappings.domainId, dom.id)),
    db
      .select({
        sub: subdomains,
        projectName: vercelProjects.name,
      })
      .from(subdomains)
      .leftJoin(vercelProjects, eq(subdomains.vercelProjectId, vercelProjects.id))
      .where(eq(subdomains.domainId, dom.id))
      .orderBy(asc(subdomains.fqdn)),
    db
      .select()
      .from(automationJobs)
      .where(eq(automationJobs.domainId, dom.id))
      .orderBy(desc(automationJobs.createdAt))
      .limit(10),
  ]);

  const regNs =
    nsRows.find((n) => n.source === "registrar")?.nameserversJson ??
    nsRows[0]?.nameserversJson ??
    [];
  const projectNames = Array.from(new Set(mapRows.map((m) => m.projectName)));

  return {
    id: dom.id,
    fqdn: dom.fqdn,
    unicodeName: dom.unicodeName,
    registrarProvider: dom.registrarProvider,
    registrationStatus: dom.registrationStatus,
    expiresAt: dom.expiresAt ? dom.expiresAt.toISOString() : null,
    autoRenew: dom.autoRenew,
    transferLocked: dom.transferLocked,
    dnssecStatus: dom.dnssecStatus,
    cloudflareStatus: dom.cloudflareStatus,
    dnsStatus: dom.dnsStatus,
    sslStatus: dom.sslStatus,
    overallStatus: dom.overallStatus,
    nameservers: regNs,
    vercelMappingCount: projectNames.length,
    vercelProjects: projectNames,
    subdomainCount: subRows.length,
    lastSyncedAt: dom.lastSyncedAt ? dom.lastSyncedAt.toISOString() : null,
    cloudflareZone: cfZone[0]
      ? {
          id: cfZone[0].id,
          cfZoneId: cfZone[0].cfZoneId,
          cfAccountId: cfZone[0].cfAccountId,
          zoneStatus: cfZone[0].zoneStatus,
          assignedNameservers: cfZone[0].assignedNameserversJson,
          originalNameservers: cfZone[0].originalNameserversJson,
          sslMode: cfZone[0].sslMode,
          edgeCertStatus: cfZone[0].edgeCertStatus,
          dnssecEnabled: cfZone[0].dnssecEnabled,
        }
      : null,
    nameserverSources: nsRows.map((n) => ({
      source: n.source,
      nameservers: n.nameserversJson,
      verifiedAt: n.verifiedAt ? n.verifiedAt.toISOString() : null,
    })),
    dnsRecords: recRows.map((r) => ({
      id: r.id,
      sourceProvider: r.sourceProvider,
      recordType: r.recordType,
      name: r.name,
      content: r.content,
      ttl: r.ttl,
      priority: r.priority,
      proxied: r.proxied,
      proxyEligible: r.proxyEligible,
      isCriticalEmailOrVerify: r.isCriticalEmailOrVerify,
    })),
    vercelMappings: mapRows.map((m) => ({
      id: m.mapping.id,
      attachedHostname: m.mapping.attachedHostname,
      projectId: m.mapping.vercelProjectId,
      projectName: m.projectName,
      teamName: m.teamName,
      vercelVerified: m.mapping.vercelVerified,
      dnsConfigured: m.mapping.dnsConfigured,
      misconfigured: m.mapping.misconfigured,
      sslStatus: m.mapping.sslStatus,
      verificationChallenges: m.mapping.verificationChallengesJson,
    })),
    subdomains: subRows.map((s) => ({
      id: s.sub.id,
      label: s.sub.label,
      fqdn: s.sub.fqdn,
      targetType: s.sub.targetType,
      targetValue: s.sub.targetValue,
      vercelProjectName: s.projectName,
      status: s.sub.status,
      sslStatus: s.sub.sslStatus,
    })),
    recentJobs: jobRows.map((j) => ({
      id: j.id,
      jobType: j.jobType,
      state: j.state,
      currentStep: j.currentStep,
      totalSteps: j.totalSteps,
      approvalRequired: j.approvalRequired,
      errorMessage: j.errorMessage,
      createdAt: j.createdAt.toISOString(),
      updatedAt: j.updatedAt.toISOString(),
    })),
  };
}
