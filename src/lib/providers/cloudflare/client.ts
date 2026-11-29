import {
  isCloudflareProxyEligible,
  normalizeDomainFqdn,
  validateDnsRecordInput,
} from "@/lib/security/validators";
import { ProviderApiError, providerFetch } from "../http-client";
import type {
  CloudflareSslInfo,
  CloudflareZoneInfo,
  DiscoveredDnsRecord,
  ProviderVerificationResult,
} from "../types";

export interface CloudflareAuth {
  apiToken: string;
  accountId?: string;
}

const CF_BASE = "https://api.cloudflare.com/client/v4";

function buildHeaders(creds: CloudflareAuth): Record<string, string> {
  return {
    Authorization: `Bearer ${creds.apiToken}`,
    Accept: "application/json",
    "Content-Type": "application/json",
  };
}

interface CfEnvelope<T> {
  success: boolean;
  errors?: Array<{ code: number; message: string }>;
  result: T;
  result_info?: { page: number; total_pages: number };
}

function parseCfResponse<T>(text: string): CfEnvelope<T> {
  const data = JSON.parse(text) as CfEnvelope<T>;
  if (!data.success) {
    const first = data.errors?.[0];
    throw new ProviderApiError({
      provider: "cloudflare",
      statusCode: 400,
      code: first ? `CF_${first.code}` : "CF_ERROR",
      message: first?.message ?? "Cloudflare API request failed.",
    });
  }
  return data;
}

export async function verifyCloudflareCredentials(
  creds: CloudflareAuth,
): Promise<ProviderVerificationResult> {
  if (!creds.apiToken.trim()) {
    return {
      valid: false,
      externalAccountId: null,
      externalAccountName: null,
      scopes: [],
      tokenExpiresAt: null,
      metadata: {},
      errorCode: "MISSING_TOKEN",
      errorMessage: "Cloudflare Scoped API Token is required.",
    };
  }

  try {
    const verifyRes = await providerFetch({
      provider: "cloudflare",
      url: `${CF_BASE}/user/tokens/verify`,
      method: "GET",
      headers: buildHeaders(creds),
    });
    const verified = parseCfResponse<{
      id: string;
      status: string;
      expires_on?: string;
    }>(verifyRes.text);

    if (verified.result.status !== "active") {
      return {
        valid: false,
        externalAccountId: null,
        externalAccountName: null,
        scopes: [],
        tokenExpiresAt: null,
        metadata: {},
        errorCode: "TOKEN_INACTIVE",
        errorMessage: `Cloudflare token status is "${verified.result.status}".`,
      };
    }

    const acctRes = await providerFetch({
      provider: "cloudflare",
      url: `${CF_BASE}/accounts?per_page=10`,
      method: "GET",
      headers: buildHeaders(creds),
    });
    const accts = parseCfResponse<Array<{ id: string; name: string }>>(acctRes.text);
    const chosen = creds.accountId
      ? accts.result.find((a) => a.id === creds.accountId) ?? accts.result[0]
      : accts.result[0];

    return {
      valid: true,
      externalAccountId: chosen?.id ?? verified.result.id,
      externalAccountName: chosen?.name ?? "Cloudflare Account",
      scopes: [
        "Zone:Read",
        "Zone:Edit",
        "DNS:Read",
        "DNS:Edit",
        "Zone Settings:Edit",
        "SSL and Certificates:Read",
      ],
      tokenExpiresAt: verified.result.expires_on
        ? new Date(verified.result.expires_on)
        : null,
      metadata: {
        tokenId: verified.result.id,
        accounts: accts.result.map((a) => ({ id: a.id, name: a.name })),
      },
    };
  } catch (err) {
    const apiErr = err instanceof ProviderApiError ? err : null;
    return {
      valid: false,
      externalAccountId: null,
      externalAccountName: null,
      scopes: [],
      tokenExpiresAt: null,
      metadata: {},
      errorCode: apiErr?.code ?? "VERIFY_FAILED",
      errorMessage: apiErr?.message ?? "Cloudflare verification failed.",
    };
  }
}

export async function listCloudflareZones(
  creds: CloudflareAuth,
): Promise<CloudflareZoneInfo[]> {
  const out: CloudflareZoneInfo[] = [];

  for (let page = 1; page <= 20; page++) {
    const res = await providerFetch({
      provider: "cloudflare",
      url: `${CF_BASE}/zones?per_page=50&page=${page}`,
      method: "GET",
      headers: buildHeaders(creds),
      timeoutMs: 6000,
      maxRetries: 1,
    });
    const parsed = parseCfResponse<
      Array<{
        id: string;
        name: string;
        status: CloudflareZoneInfo["status"];
        name_servers: string[];
        original_name_servers?: string[];
        account: { id: string };
        plan?: { name?: string };
      }>
    >(res.text);

    for (const z of parsed.result) {
      if (z.status === "deleted" || z.status === "moved") {
        continue;
      }
      out.push({
        cfZoneId: z.id,
        cfAccountId: z.account.id,
        name: normalizeDomainFqdn(z.name),
        status: z.status,
        nameServers: (z.name_servers ?? []).map((ns) => ns.toLowerCase()),
        originalNameServers: (z.original_name_servers ?? []).map((ns) =>
          ns.toLowerCase(),
        ),
        planName: z.plan?.name ?? "Free",
      });
    }

    const totalPages = parsed.result_info?.total_pages ?? 1;
    if (page >= totalPages) break;
  }

  return out;
}

export async function listCloudflareRegistrarDomains(
  creds: CloudflareAuth,
  accountId: string,
): Promise<Array<{ fqdn: string; expiresAt: Date | null; autoRenew: boolean | null }>> {
  const res = await providerFetch({
    provider: "cloudflare",
    url: `${CF_BASE}/accounts/${encodeURIComponent(accountId)}/registrar/domains`,
    method: "GET",
    headers: buildHeaders(creds),
    timeoutMs: 6000,
    maxRetries: 1,
  });
  const parsed = parseCfResponse<
    Array<{
      name?: string;
      expires_at?: string;
      auto_renew?: boolean;
    }>
  >(res.text);
  return (parsed.result ?? [])
    .filter((d) => Boolean(d.name))
    .map((d) => ({
      fqdn: normalizeDomainFqdn(d.name!),
      expiresAt: d.expires_at ? new Date(d.expires_at) : null,
      autoRenew: typeof d.auto_renew === "boolean" ? d.auto_renew : null,
    }));
}

export async function findOrCreateCloudflareZone(
  creds: CloudflareAuth,
  domain: string,
  accountId: string,
): Promise<CloudflareZoneInfo> {
  const fqdn = normalizeDomainFqdn(domain);
  const existingRes = await providerFetch({
    provider: "cloudflare",
    url: `${CF_BASE}/zones?name=${encodeURIComponent(fqdn)}`,
    method: "GET",
    headers: buildHeaders(creds),
  });
  const existing = parseCfResponse<
    Array<{
      id: string;
      name: string;
      status: CloudflareZoneInfo["status"];
      name_servers: string[];
      original_name_servers?: string[];
      account: { id: string };
      plan?: { name?: string };
    }>
  >(existingRes.text);

  const match = existing.result[0];
  if (match) {
    return {
      cfZoneId: match.id,
      cfAccountId: match.account.id,
      name: fqdn,
      status: match.status,
      nameServers: (match.name_servers ?? []).map((n) => n.toLowerCase()),
      originalNameServers: (match.original_name_servers ?? []).map((n) =>
        n.toLowerCase(),
      ),
      planName: match.plan?.name ?? "Free",
    };
  }

  const createdRes = await providerFetch({
    provider: "cloudflare",
    url: `${CF_BASE}/zones`,
    method: "POST",
    headers: buildHeaders(creds),
    body: JSON.stringify({
      name: fqdn,
      account: { id: accountId },
      type: "full",
    }),
  });
  const created = parseCfResponse<{
    id: string;
    name: string;
    status: CloudflareZoneInfo["status"];
    name_servers: string[];
    original_name_servers?: string[];
    account: { id: string };
    plan?: { name?: string };
  }>(createdRes.text);

  return {
    cfZoneId: created.result.id,
    cfAccountId: created.result.account.id,
    name: fqdn,
    status: created.result.status,
    nameServers: (created.result.name_servers ?? []).map((n) => n.toLowerCase()),
    originalNameServers: (created.result.original_name_servers ?? []).map((n) =>
      n.toLowerCase(),
    ),
    planName: created.result.plan?.name ?? "Free",
  };
}

export async function triggerCloudflareActivationCheck(
  creds: CloudflareAuth,
  zoneId: string,
): Promise<void> {
  await providerFetch({
    provider: "cloudflare",
    url: `${CF_BASE}/zones/${encodeURIComponent(zoneId)}/activation_check`,
    method: "PUT",
    headers: buildHeaders(creds),
    timeoutMs: 5000,
    maxRetries: 0,
  }).catch(() => undefined);
}

export async function listCloudflareDnsRecords(
  creds: CloudflareAuth,
  zoneId: string,
): Promise<DiscoveredDnsRecord[]> {
  const out: DiscoveredDnsRecord[] = [];
  for (let page = 1; page <= 20; page++) {
    const res = await providerFetch({
      provider: "cloudflare",
      url: `${CF_BASE}/zones/${encodeURIComponent(zoneId)}/dns_records?per_page=100&page=${page}`,
      method: "GET",
      headers: buildHeaders(creds),
      timeoutMs: 6000,
      maxRetries: 1,
    });
    const parsed = parseCfResponse<
      Array<{
        id: string;
        type: string;
        name: string;
        content: string;
        ttl: number;
        priority?: number;
        proxied?: boolean;
      }>
    >(res.text);

    for (const r of parsed.result) {
      const upper = r.type.toUpperCase();
      if (!["A", "AAAA", "CNAME", "MX", "TXT", "CAA", "SRV", "NS"].includes(upper)) {
        continue;
      }
      out.push({
        externalRecordId: r.id,
        type: upper as DiscoveredDnsRecord["type"],
        name: r.name.toLowerCase(),
        content: r.content,
        ttl: r.ttl,
        priority: r.priority ?? null,
        proxied: Boolean(r.proxied),
      });
    }

    const totalPages = parsed.result_info?.total_pages ?? 1;
    if (page >= totalPages) break;
  }
  return out;
}

export async function upsertCloudflareDnsRecord(
  creds: CloudflareAuth,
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
  const validated = validateDnsRecordInput({
    type: input.type,
    name: input.name,
    content: input.content,
    ttl: input.ttl,
    priority: input.priority ?? null,
    proxied:
      Boolean(input.proxied) &&
      isCloudflareProxyEligible({
        type: input.type,
        name: input.name,
        content: input.content,
      }),
  });

  const existing = await listCloudflareDnsRecords(creds, zoneId);
  const exact = existing.find(
    (r) =>
      r.type === validated.type &&
      r.name === validated.name &&
      r.content === validated.content,
  );

  if (exact?.externalRecordId) {
    if (exact.proxied === validated.proxied && exact.ttl === validated.ttl) {
      return { externalRecordId: exact.externalRecordId, proxied: exact.proxied };
    }
    const updRes = await providerFetch({
      provider: "cloudflare",
      url: `${CF_BASE}/zones/${encodeURIComponent(zoneId)}/dns_records/${encodeURIComponent(exact.externalRecordId)}`,
      method: "PUT",
      headers: buildHeaders(creds),
      body: JSON.stringify({
        type: validated.type,
        name: validated.name,
        content: validated.content,
        ttl: validated.ttl,
        ...(validated.priority !== null ? { priority: validated.priority } : {}),
        proxied: validated.proxied,
      }),
    });
    const updated = parseCfResponse<{ id: string; proxied?: boolean }>(updRes.text);
    return {
      externalRecordId: updated.result.id,
      proxied: Boolean(updated.result.proxied),
    };
  }

  const createRes = await providerFetch({
    provider: "cloudflare",
    url: `${CF_BASE}/zones/${encodeURIComponent(zoneId)}/dns_records`,
    method: "POST",
    headers: buildHeaders(creds),
    body: JSON.stringify({
      type: validated.type,
      name: validated.name,
      content: validated.content,
      ttl: validated.ttl,
      ...(validated.priority !== null ? { priority: validated.priority } : {}),
      proxied: validated.proxied,
    }),
  });
  const created = parseCfResponse<{ id: string; proxied?: boolean }>(createRes.text);
  return {
    externalRecordId: created.result.id,
    proxied: Boolean(created.result.proxied),
  };
}

export async function deleteCloudflareDnsRecord(
  creds: CloudflareAuth,
  zoneId: string,
  recordId: string,
): Promise<void> {
  await providerFetch({
    provider: "cloudflare",
    url: `${CF_BASE}/zones/${encodeURIComponent(zoneId)}/dns_records/${encodeURIComponent(recordId)}`,
    method: "DELETE",
    headers: buildHeaders(creds),
  });
}

export async function triggerAndReviewCloudflareScan(
  creds: CloudflareAuth,
  zoneId: string,
): Promise<DiscoveredDnsRecord[]> {
  await providerFetch({
    provider: "cloudflare",
    url: `${CF_BASE}/zones/${encodeURIComponent(zoneId)}/dns_records/scan/trigger`,
    method: "POST",
    headers: buildHeaders(creds),
  }).catch(() => undefined);

  const reviewRes = await providerFetch({
    provider: "cloudflare",
    url: `${CF_BASE}/zones/${encodeURIComponent(zoneId)}/dns_records/scan/review`,
    method: "GET",
    headers: buildHeaders(creds),
  }).catch(() => null);

  if (!reviewRes) return [];
  const parsed = parseCfResponse<
    Array<{
      type: string;
      name: string;
      content: string;
      ttl?: number;
      priority?: number;
    }>
  >(reviewRes.text);

  return (parsed.result ?? [])
    .filter((r) =>
      ["A", "AAAA", "CNAME", "MX", "TXT", "CAA", "SRV", "NS"].includes(
        r.type.toUpperCase(),
      ),
    )
    .map((r) => ({
      externalRecordId: null,
      type: r.type.toUpperCase() as DiscoveredDnsRecord["type"],
      name: r.name.toLowerCase(),
      content: r.content,
      ttl: r.ttl ?? 3600,
      priority: r.priority ?? null,
      proxied: false,
    }));
}

export async function configureCloudflareSslAndInspect(
  creds: CloudflareAuth,
  zoneId: string,
  sslMode: "full" | "strict",
): Promise<CloudflareSslInfo> {
  await providerFetch({
    provider: "cloudflare",
    url: `${CF_BASE}/zones/${encodeURIComponent(zoneId)}/settings/ssl`,
    method: "PATCH",
    headers: buildHeaders(creds),
    body: JSON.stringify({ value: sslMode }),
  });

  await providerFetch({
    provider: "cloudflare",
    url: `${CF_BASE}/zones/${encodeURIComponent(zoneId)}/settings/min_tls_version`,
    method: "PATCH",
    headers: buildHeaders(creds),
    body: JSON.stringify({ value: "1.2" }),
  });

  await providerFetch({
    provider: "cloudflare",
    url: `${CF_BASE}/zones/${encodeURIComponent(zoneId)}/settings/always_use_https`,
    method: "PATCH",
    headers: buildHeaders(creds),
    body: JSON.stringify({ value: "on" }),
  });

  const packsRes = await providerFetch({
    provider: "cloudflare",
    url: `${CF_BASE}/zones/${encodeURIComponent(zoneId)}/ssl/certificate_packs`,
    method: "GET",
    headers: buildHeaders(creds),
  });
  const packs = parseCfResponse<Array<{ status: string }>>(packsRes.text);
  const hasActive = packs.result.some((p) => p.status === "active");

  return {
    sslMode,
    minTlsVersion: "1.2",
    alwaysUseHttps: true,
    edgeCertStatus: hasActive ? "active" : packs.result[0]?.status ?? "pending",
  };
}

export async function getCloudflareDnssecStatus(
  creds: CloudflareAuth,
  zoneId: string,
): Promise<{ status: string }> {
  const res = await providerFetch({
    provider: "cloudflare",
    url: `${CF_BASE}/zones/${encodeURIComponent(zoneId)}/dnssec`,
    method: "GET",
    headers: buildHeaders(creds),
  });
  const parsed = parseCfResponse<{ status: string }>(res.text);
  return { status: parsed.result.status };
}
