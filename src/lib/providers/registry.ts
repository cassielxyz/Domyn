import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import {
  encryptedCredentials,
  providerConnections,
  type ProviderType,
} from "@/db/schema";
import { decryptCredentialPayload } from "@/lib/crypto/vault";
import { normalizeDomainFqdn } from "@/lib/security/validators";
import {
  listGoDaddyDnsRecords,
  listGoDaddyDomains,
  updateGoDaddyNameservers,
  verifyGoDaddyCredentials,
} from "./godaddy/client";
import {
  listNamecheapDomains,
  listNamecheapHostRecords,
  updateNamecheapCustomNameservers,
  verifyNamecheapCredentials,
} from "./namecheap/client";
import {
  deleteNamecomDnssecKey,
  listNamecomDnsRecords,
  listNamecomDnssec,
  listNamecomDomains,
  updateNamecomNameservers,
  verifyNamecomCredentials,
} from "./namecom/client";
import {
  configureCloudflareSslAndInspect,
  deleteCloudflareDnsRecord,
  findOrCreateCloudflareZone,
  getCloudflareDnssecStatus,
  listCloudflareDnsRecords,
  listCloudflareRegistrarDomains,
  listCloudflareZones,
  triggerCloudflareActivationCheck,
  triggerAndReviewCloudflareScan,
  upsertCloudflareDnsRecord,
  verifyCloudflareCredentials,
} from "./cloudflare/client";
import {
  addDomainToVercelProject,
  getVercelDomainConfig,
  getVercelProjectDomain,
  listVercelAccountDomains,
  listVercelProjectDomains,
  listVercelProjects,
  listVercelTeams,
  removeDomainFromVercelProject,
  verifyVercelCredentials,
  verifyVercelProjectDomain,
} from "./vercel/client";
import {
  getMockWorkspaceState,
  mockUpdateRegistrarNameservers,
  mockVerifyCredentials,
} from "./mock/store";
import type {
  CloudflareSslInfo,
  CloudflareZoneInfo,
  DiscoveredDnsRecord,
  DiscoveredRegistrarDomain,
  ProviderCredentialPayload,
  ProviderVerificationResult,
  VercelDomainAttachment,
  VercelDomainConfig,
  VercelProjectInfo,
  VercelTeamInfo,
} from "./types";

export function isMockProviderMode(): boolean {
  return process.env.DOMYN_PROVIDER_MODE !== "live";
}

export async function loadDecryptedProviderConnection(
  workspaceId: string,
  connectionId: string,
): Promise<{
  connection: typeof providerConnections.$inferSelect;
  credentials: ProviderCredentialPayload;
}> {
  const db = await getDb();
  const [conn] = await db
    .select()
    .from(providerConnections)
    .where(
      and(
        eq(providerConnections.id, connectionId),
        eq(providerConnections.workspaceId, workspaceId),
      ),
    )
    .limit(1);

  if (!conn) {
    throw new Error("Provider connection not found in workspace.");
  }

  const [cred] = await db
    .select()
    .from(encryptedCredentials)
    .where(
      and(
        eq(encryptedCredentials.connectionId, conn.id),
        eq(encryptedCredentials.workspaceId, workspaceId),
      ),
    )
    .limit(1);

  if (!cred) {
    throw new Error("Encrypted credential missing for connection.");
  }

  const credentials = decryptCredentialPayload<ProviderCredentialPayload>(
    {
      keyVersion: cred.keyVersion,
      saltB64: cred.saltB64,
      ivB64: cred.ivB64,
      authTagB64: cred.authTagB64,
      ciphertextB64: cred.ciphertextB64,
    },
    {
      workspaceId,
      connectionId: conn.id,
      provider: conn.provider,
    },
  );

  return { connection: conn, credentials };
}

export async function verifyProviderCredentials(
  payload: ProviderCredentialPayload,
): Promise<ProviderVerificationResult> {
  if (isMockProviderMode()) {
    return mockVerifyCredentials(payload);
  }

  switch (payload.provider) {
    case "godaddy":
      return verifyGoDaddyCredentials(payload);
    case "namecheap":
      return verifyNamecheapCredentials(payload);
    case "namecom":
      return verifyNamecomCredentials(payload);
    case "cloudflare":
      return verifyCloudflareCredentials(payload);
    case "vercel":
      return verifyVercelCredentials(payload);
  }
}

export async function fetchRegistrarDomains(
  workspaceId: string,
  creds: ProviderCredentialPayload,
): Promise<DiscoveredRegistrarDomain[]> {
  if (isMockProviderMode()) {
    const state = getMockWorkspaceState(workspaceId);
    if (creds.provider === "godaddy") return [...state.godaddyDomains];
    if (creds.provider === "namecheap") return [...state.namecheapDomains];
    if (creds.provider === "namecom") return [...state.namecomDomains];
    return [];
  }

  if (creds.provider === "godaddy") return listGoDaddyDomains(creds);
  if (creds.provider === "namecheap") return listNamecheapDomains(creds);
  if (creds.provider === "namecom") return listNamecomDomains(creds);
  return [];
}

export async function fetchRegistrarDnsRecords(
  workspaceId: string,
  creds: ProviderCredentialPayload,
  domain: string,
): Promise<DiscoveredDnsRecord[]> {
  const fqdn = normalizeDomainFqdn(domain);
  if (isMockProviderMode()) {
    const state = getMockWorkspaceState(workspaceId);
    return [...(state.registrarRecords.get(fqdn) ?? [])];
  }
  if (creds.provider === "godaddy") return listGoDaddyDnsRecords(creds, fqdn);
  if (creds.provider === "namecheap") return listNamecheapHostRecords(creds, fqdn);
  if (creds.provider === "namecom") return listNamecomDnsRecords(creds, fqdn);
  return [];
}

export async function setRegistrarNameservers(
  workspaceId: string,
  creds: ProviderCredentialPayload,
  domain: string,
  nameservers: string[],
): Promise<void> {
  const fqdn = normalizeDomainFqdn(domain);
  if (isMockProviderMode()) {
    if (
      creds.provider === "godaddy" ||
      creds.provider === "namecheap" ||
      creds.provider === "namecom"
    ) {
      mockUpdateRegistrarNameservers(
        workspaceId,
        creds.provider,
        fqdn,
        nameservers,
        creds.provider === "namecheap" ? creds.clientIp : undefined,
      );
      return;
    }
    throw new Error(`Provider ${creds.provider} cannot update registrar nameservers.`);
  }

  if (creds.provider === "godaddy") {
    await updateGoDaddyNameservers(creds, fqdn, nameservers);
    return;
  }
  if (creds.provider === "namecheap") {
    await updateNamecheapCustomNameservers(creds, fqdn, nameservers);
    return;
  }
  if (creds.provider === "namecom") {
    await updateNamecomNameservers(creds, fqdn, nameservers);
    return;
  }
  throw new Error(`Provider ${creds.provider} does not support nameserver updates.`);
}

export async function fetchRegistrarDnssecKeys(
  workspaceId: string,
  creds: ProviderCredentialPayload,
  domain: string,
): Promise<Array<{ keyTag: number; algorithm: number; digestType: number; digest: string }>> {
  const fqdn = normalizeDomainFqdn(domain);
  if (isMockProviderMode()) {
    const state = getMockWorkspaceState(workspaceId);
    if (creds.provider === "namecom") {
      return [...(state.namecomDnssec.get(fqdn) ?? [])];
    }
    return [];
  }
  if (creds.provider === "namecom") {
    return listNamecomDnssec(creds, fqdn);
  }
  return [];
}

export async function removeRegistrarDnssecKey(
  workspaceId: string,
  creds: ProviderCredentialPayload,
  domain: string,
  keyTag: number,
): Promise<void> {
  const fqdn = normalizeDomainFqdn(domain);
  if (isMockProviderMode()) {
    const state = getMockWorkspaceState(workspaceId);
    if (creds.provider === "namecom") {
      const existing = state.namecomDnssec.get(fqdn) ?? [];
      state.namecomDnssec.set(
        fqdn,
        existing.filter((k) => k.keyTag !== keyTag),
      );
      const target = state.namecomDomains.find((d) => d.fqdn === fqdn);
      if (target) target.dnssecEnabled = (state.namecomDnssec.get(fqdn) ?? []).length > 0;
      return;
    }
    throw new Error(`DNSSEC API removal is unsupported on ${creds.provider}.`);
  }
  if (creds.provider === "namecom") {
    await deleteNamecomDnssecKey(creds, fqdn, keyTag);
    return;
  }
  throw new Error(`DNSSEC API removal is unsupported on ${creds.provider}.`);
}

export async function fetchCloudflareZones(
  workspaceId: string,
  creds: Extract<ProviderCredentialPayload, { provider: "cloudflare" }>,
): Promise<CloudflareZoneInfo[]> {
  if (isMockProviderMode()) {
    return Array.from(getMockWorkspaceState(workspaceId).cloudflareZones.values());
  }
  return listCloudflareZones(creds);
}

export async function ensureCloudflareZone(
  workspaceId: string,
  creds: Extract<ProviderCredentialPayload, { provider: "cloudflare" }>,
  domain: string,
  accountId: string,
): Promise<CloudflareZoneInfo> {
  const fqdn = normalizeDomainFqdn(domain);
  if (isMockProviderMode()) {
    const state = getMockWorkspaceState(workspaceId);
    const existing = state.cloudflareZones.get(fqdn);
    if (existing) return existing;

    const regMatch =
      state.godaddyDomains.find((d) => d.fqdn === fqdn) ??
      state.namecheapDomains.find((d) => d.fqdn === fqdn) ??
      state.namecomDomains.find((d) => d.fqdn === fqdn);

    const created: CloudflareZoneInfo = {
      cfZoneId: `cf_zone_${fqdn.replace(/[^a-z0-9]/g, "_")}`,
      cfAccountId: accountId || "cf_acc_domyn_01",
      name: fqdn,
      status: "pending",
      nameServers: ["aria.ns.cloudflare.com", "noah.ns.cloudflare.com"],
      originalNameServers: regMatch?.nameservers ?? [],
      planName: "Free Website",
    };
    state.cloudflareZones.set(fqdn, created);
    state.cloudflareRecords.set(created.cfZoneId, []);
    return created;
  }
  return findOrCreateCloudflareZone(creds, fqdn, accountId);
}

export async function scanCloudflareZoneRecords(
  workspaceId: string,
  creds: Extract<ProviderCredentialPayload, { provider: "cloudflare" }>,
  zoneId: string,
  domain: string,
): Promise<DiscoveredDnsRecord[]> {
  if (isMockProviderMode()) {
    const state = getMockWorkspaceState(workspaceId);
    return [...(state.registrarRecords.get(normalizeDomainFqdn(domain)) ?? [])];
  }
  return triggerAndReviewCloudflareScan(creds, zoneId);
}

export async function fetchCloudflareRecords(
  workspaceId: string,
  creds: Extract<ProviderCredentialPayload, { provider: "cloudflare" }>,
  zoneId: string,
): Promise<DiscoveredDnsRecord[]> {
  if (isMockProviderMode()) {
    return [...(getMockWorkspaceState(workspaceId).cloudflareRecords.get(zoneId) ?? [])];
  }
  return listCloudflareDnsRecords(creds, zoneId);
}

export async function upsertCloudflareRecord(
  workspaceId: string,
  creds: Extract<ProviderCredentialPayload, { provider: "cloudflare" }>,
  zoneId: string,
  input: {
    type: DiscoveredDnsRecord["type"];
    name: string;
    content: string;
    ttl: number;
    priority?: number | null;
    proxied?: boolean;
  },
): Promise<{ externalRecordId: string; proxied: boolean }> {
  if (isMockProviderMode()) {
    const state = getMockWorkspaceState(workspaceId);
    const list = state.cloudflareRecords.get(zoneId) ?? [];
    const normalizedName = input.name.toLowerCase();
    const existing = list.find(
      (r) =>
        r.type === input.type &&
        r.name === normalizedName &&
        r.content === input.content,
    );
    if (existing?.externalRecordId) {
      existing.ttl = input.ttl;
      existing.proxied = Boolean(input.proxied);
      return { externalRecordId: existing.externalRecordId, proxied: existing.proxied };
    }
    const id = `cf_rec_${list.length + 1}_${Date.now()}`;
    list.push({
      externalRecordId: id,
      type: input.type,
      name: normalizedName,
      content: input.content,
      ttl: input.ttl,
      priority: input.priority ?? null,
      proxied: Boolean(input.proxied),
    });
    state.cloudflareRecords.set(zoneId, list);
    return { externalRecordId: id, proxied: Boolean(input.proxied) };
  }
  return upsertCloudflareDnsRecord(creds, zoneId, input);
}

export async function removeCloudflareRecord(
  workspaceId: string,
  creds: Extract<ProviderCredentialPayload, { provider: "cloudflare" }>,
  zoneId: string,
  recordId: string,
): Promise<void> {
  if (isMockProviderMode()) {
    const state = getMockWorkspaceState(workspaceId);
    const list = state.cloudflareRecords.get(zoneId) ?? [];
    state.cloudflareRecords.set(
      zoneId,
      list.filter((r) => r.externalRecordId !== recordId),
    );
    return;
  }
  return deleteCloudflareDnsRecord(creds, zoneId, recordId);
}

export async function refreshCloudflareZoneStatus(
  workspaceId: string,
  creds: Extract<ProviderCredentialPayload, { provider: "cloudflare" }>,
  domain: string,
): Promise<CloudflareZoneInfo | null> {
  const fqdn = normalizeDomainFqdn(domain);
  if (isMockProviderMode()) {
    const state = getMockWorkspaceState(workspaceId);
    const zone = state.cloudflareZones.get(fqdn);
    if (!zone) return null;
    const reg =
      state.godaddyDomains.find((d) => d.fqdn === fqdn) ??
      state.namecheapDomains.find((d) => d.fqdn === fqdn) ??
      state.namecomDomains.find((d) => d.fqdn === fqdn);
    if (
      reg &&
      zone.nameServers.every((ns) => reg.nameservers.includes(ns)) &&
      !reg.dnssecEnabled
    ) {
      zone.status = "active";
    }
    return zone;
  }
  const zones = await listCloudflareZones(creds);
  return zones.find((z) => z.name === fqdn) ?? null;
}

export async function requestCloudflareActivationCheck(
  _workspaceId: string,
  creds: Extract<ProviderCredentialPayload, { provider: "cloudflare" }>,
  zoneId: string,
): Promise<void> {
  if (isMockProviderMode()) return;
  await triggerCloudflareActivationCheck(creds, zoneId);
}

export async function applyCloudflareSsl(
  workspaceId: string,
  creds: Extract<ProviderCredentialPayload, { provider: "cloudflare" }>,
  zoneId: string,
  sslMode: "full" | "strict",
): Promise<CloudflareSslInfo> {
  if (isMockProviderMode()) {
    const state = getMockWorkspaceState(workspaceId);
    const info: CloudflareSslInfo = {
      sslMode,
      minTlsVersion: "1.2",
      alwaysUseHttps: true,
      edgeCertStatus: "active",
    };
    state.cloudflareSsl.set(zoneId, info);
    return info;
  }
  return configureCloudflareSslAndInspect(creds, zoneId, sslMode);
}

export async function inspectCloudflareDnssec(
  workspaceId: string,
  creds: Extract<ProviderCredentialPayload, { provider: "cloudflare" }>,
  zoneId: string,
): Promise<{ status: string }> {
  if (isMockProviderMode()) {
    return { status: "disabled" };
  }
  return getCloudflareDnssecStatus(creds, zoneId);
}

export async function fetchCloudflareRegistrarDomains(
  _workspaceId: string,
  creds: Extract<ProviderCredentialPayload, { provider: "cloudflare" }>,
  accountId: string,
): Promise<Array<{ fqdn: string; expiresAt: Date | null; autoRenew: boolean | null }>> {
  if (isMockProviderMode()) {
    return [];
  }
  return listCloudflareRegistrarDomains(creds, accountId).catch(() => []);
}

export async function fetchVercelTeams(
  workspaceId: string,
  creds: Extract<ProviderCredentialPayload, { provider: "vercel" }>,
): Promise<VercelTeamInfo[]> {
  if (isMockProviderMode()) {
    return [...getMockWorkspaceState(workspaceId).vercelTeams];
  }
  return listVercelTeams(creds);
}

export async function fetchVercelProjects(
  workspaceId: string,
  creds: Extract<ProviderCredentialPayload, { provider: "vercel" }>,
  teamId?: string | null,
): Promise<VercelProjectInfo[]> {
  if (isMockProviderMode()) {
    return getMockWorkspaceState(workspaceId).vercelProjects.filter(
      (p) => p.vercelTeamId === (teamId ?? null),
    );
  }
  return listVercelProjects(creds, teamId);
}

export async function fetchVercelAccountDomains(
  _workspaceId: string,
  creds: Extract<ProviderCredentialPayload, { provider: "vercel" }>,
  teamId?: string | null,
): Promise<Array<{ name: string; expiresAt: Date | null }>> {
  if (isMockProviderMode()) {
    return [];
  }
  return listVercelAccountDomains(creds, teamId).catch(() => []);
}

export async function fetchVercelProjectDomains(
  workspaceId: string,
  creds: Extract<ProviderCredentialPayload, { provider: "vercel" }>,
  projectId: string,
  teamId?: string | null,
): Promise<VercelDomainAttachment[]> {
  if (isMockProviderMode()) {
    return [
      ...(getMockWorkspaceState(workspaceId).vercelAttachments.get(projectId) ?? []),
    ];
  }
  return listVercelProjectDomains(creds, projectId, teamId);
}

export async function attachVercelProjectDomain(
  workspaceId: string,
  creds: Extract<ProviderCredentialPayload, { provider: "vercel" }>,
  input: {
    projectId: string;
    domain: string;
    teamId?: string | null;
    redirect?: string | null;
    redirectStatusCode?: 301 | 302 | 307 | 308 | null;
  },
): Promise<VercelDomainAttachment> {
  const fqdn = normalizeDomainFqdn(input.domain);
  if (isMockProviderMode()) {
    const state = getMockWorkspaceState(workspaceId);
    const list = state.vercelAttachments.get(input.projectId) ?? [];
    const existing = list.find((d) => d.name === fqdn);
    if (existing) return existing;

    const requiresTxtChallenge = fqdn.startsWith("verify-");
    const apexParts = fqdn.split(".");
    const apexName = apexParts.slice(-2).join(".");
    const attachment: VercelDomainAttachment = {
      name: fqdn,
      apexName,
      projectId: input.projectId,
      verified: !requiresTxtChallenge,
      redirect: input.redirect ? normalizeDomainFqdn(input.redirect) : null,
      redirectStatusCode: input.redirectStatusCode ?? null,
      verification: requiresTxtChallenge
        ? [
            {
              type: "TXT",
              domain: `_vercel.${apexName}`,
              value: `vc-domain-verify=${fqdn},domyn9912`,
              reason: "Domain ownership challenge required.",
            },
          ]
        : [],
    };
    list.push(attachment);
    state.vercelAttachments.set(input.projectId, list);
    return attachment;
  }
  return addDomainToVercelProject(creds, input);
}

export async function verifyVercelAttachment(
  workspaceId: string,
  creds: Extract<ProviderCredentialPayload, { provider: "vercel" }>,
  projectId: string,
  domain: string,
  teamId?: string | null,
): Promise<VercelDomainAttachment> {
  const fqdn = normalizeDomainFqdn(domain);
  if (isMockProviderMode()) {
    const state = getMockWorkspaceState(workspaceId);
    const list = state.vercelAttachments.get(projectId) ?? [];
    const item = list.find((d) => d.name === fqdn);
    if (!item) {
      throw new Error(`Domain ${fqdn} not attached to Vercel project ${projectId}.`);
    }
    item.verified = true;
    item.verification = [];
    return item;
  }
  return verifyVercelProjectDomain(creds, projectId, fqdn, teamId);
}

export async function inspectVercelAttachment(
  workspaceId: string,
  creds: Extract<ProviderCredentialPayload, { provider: "vercel" }>,
  projectId: string,
  domain: string,
  teamId?: string | null,
): Promise<VercelDomainAttachment> {
  const fqdn = normalizeDomainFqdn(domain);
  if (isMockProviderMode()) {
    const list =
      getMockWorkspaceState(workspaceId).vercelAttachments.get(projectId) ?? [];
    const found = list.find((d) => d.name === fqdn);
    if (!found) throw new Error(`Domain ${fqdn} not found on project.`);
    return found;
  }
  return getVercelProjectDomain(creds, projectId, fqdn, teamId);
}

export async function fetchVercelDomainDnsConfig(
  workspaceId: string,
  creds: Extract<ProviderCredentialPayload, { provider: "vercel" }>,
  domain: string,
  teamId?: string | null,
): Promise<VercelDomainConfig> {
  const fqdn = normalizeDomainFqdn(domain);
  if (isMockProviderMode()) {
    const state = getMockWorkspaceState(workspaceId);
    const custom = state.vercelDomainConfigs.get(fqdn);

    const recommendedIPv4 = custom?.recommendedIPv4 ?? [
      { rank: 1, value: ["76.76.21.21"] },
    ];
    const recommendedCNAME = custom?.recommendedCNAME ?? [
      { rank: 1, value: "cname.vercel-dns.com" },
    ];
    const expectedIps = new Set(recommendedIPv4.flatMap((r) => r.value));
    const expectedCname = recommendedCNAME[0]?.value ?? "cname.vercel-dns.com";

    const labelCount = fqdn.split(".").length;
    const isApex = labelCount <= 2;
    const apexDomain = fqdn.split(".").slice(-2).join(".");
    const zone = state.cloudflareZones.get(apexDomain);
    const cfRecs = zone ? state.cloudflareRecords.get(zone.cfZoneId) ?? [] : [];
    const hasExpectedA = cfRecs.some(
      (r) => r.type === "A" && r.name === fqdn && expectedIps.has(r.content),
    );
    const hasExpectedCname = cfRecs.some(
      (r) =>
        r.type === "CNAME" &&
        r.name === fqdn &&
        r.content.toLowerCase() === expectedCname.toLowerCase(),
    );
    const configured = isApex ? hasExpectedA : hasExpectedCname;

    return {
      configuredBy: configured ? (isApex ? "A" : "CNAME") : null,
      misconfigured: !configured,
      recommendedIPv4,
      recommendedCNAME,
      acceptedChallenges: custom?.acceptedChallenges ?? ["dns-01", "http-01"],
    };
  }
  return getVercelDomainConfig(creds, fqdn, teamId);
}

export async function detachVercelProjectDomain(
  workspaceId: string,
  creds: Extract<ProviderCredentialPayload, { provider: "vercel" }>,
  projectId: string,
  domain: string,
  teamId?: string | null,
): Promise<void> {
  const fqdn = normalizeDomainFqdn(domain);
  if (isMockProviderMode()) {
    const state = getMockWorkspaceState(workspaceId);
    const list = state.vercelAttachments.get(projectId) ?? [];
    state.vercelAttachments.set(
      projectId,
      list.filter((d) => d.name !== fqdn),
    );
    return;
  }
  return removeDomainFromVercelProject(creds, projectId, fqdn, teamId);
}

export function isRegistrarProvider(provider: ProviderType): boolean {
  return provider === "godaddy" || provider === "namecheap" || provider === "namecom";
}
