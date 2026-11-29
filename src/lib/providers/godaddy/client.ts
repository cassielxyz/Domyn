import type { ProviderEnvironment } from "@/db/schema";
import { normalizeDomainFqdn, validateDnsRecordInput } from "@/lib/security/validators";
import { ProviderApiError, providerFetch } from "../http-client";
import type {
  DiscoveredDnsRecord,
  DiscoveredRegistrarDomain,
  ProviderVerificationResult,
} from "../types";

export interface GoDaddyAuth {
  environment: ProviderEnvironment;
  authMethod: "pat" | "sso_key";
  accessToken?: string;
  apiKey?: string;
  apiSecret?: string;
}

function getBaseUrl(environment: ProviderEnvironment): string {
  return environment === "sandbox"
    ? "https://api.ote-godaddy.com"
    : "https://api.godaddy.com";
}

function buildHeaders(creds: GoDaddyAuth): Record<string, string> {
  const authHeader =
    creds.authMethod === "pat"
      ? `Bearer ${creds.accessToken ?? ""}`
      : `sso-key ${creds.apiKey ?? ""}:${creds.apiSecret ?? ""}`;

  return {
    Authorization: authHeader,
    Accept: "application/json",
    "Content-Type": "application/json",
  };
}

export async function verifyGoDaddyCredentials(
  creds: GoDaddyAuth,
): Promise<ProviderVerificationResult> {
  if (creds.authMethod === "pat" && !creds.accessToken?.trim()) {
    return {
      valid: false,
      externalAccountId: null,
      externalAccountName: null,
      scopes: [],
      tokenExpiresAt: null,
      metadata: {},
      errorCode: "MISSING_TOKEN",
      errorMessage: "GoDaddy Personal Access Token is required.",
    };
  }
  if (
    creds.authMethod === "sso_key" &&
    (!creds.apiKey?.trim() || !creds.apiSecret?.trim())
  ) {
    return {
      valid: false,
      externalAccountId: null,
      externalAccountName: null,
      scopes: [],
      tokenExpiresAt: null,
      metadata: {},
      errorCode: "MISSING_KEY_PAIR",
      errorMessage: "GoDaddy API key and secret are required for sso-key auth.",
    };
  }

  try {
    const res = await providerFetch({
      provider: "godaddy",
      url: `${getBaseUrl(creds.environment)}/v1/domains?limit=5`,
      method: "GET",
      headers: buildHeaders(creds),
    });
    const domains = JSON.parse(res.text) as Array<{ domain?: string }>;
    return {
      valid: true,
      externalAccountId: `gd-${creds.environment}`,
      externalAccountName:
        creds.environment === "sandbox" ? "GoDaddy OTE Sandbox" : "GoDaddy Production",
      scopes: ["domains.domain:read", "domains.domain:update", "domains.dns:update"],
      tokenExpiresAt: null,
      metadata: {
        authMethod: creds.authMethod,
        sampleDomainCount: Array.isArray(domains) ? domains.length : 0,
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
      errorMessage:
        apiErr?.statusCode === 401 || apiErr?.statusCode === 403
          ? "GoDaddy rejected credentials or account lacks API domain eligibility."
          : (apiErr?.message ?? "GoDaddy verification failed."),
    };
  }
}

export async function listGoDaddyDomains(
  creds: GoDaddyAuth,
): Promise<DiscoveredRegistrarDomain[]> {
  const results: DiscoveredRegistrarDomain[] = [];
  let marker: string | undefined;

  for (let page = 0; page < 20; page++) {
    const qs = new URLSearchParams({ limit: "100", includes: "nameServers" });
    if (marker) qs.set("marker", marker);

    const res = await providerFetch({
      provider: "godaddy",
      url: `${getBaseUrl(creds.environment)}/v1/domains?${qs.toString()}`,
      method: "GET",
      headers: buildHeaders(creds),
      timeoutMs: 6000,
      maxRetries: 1,
    });

    const items = JSON.parse(res.text) as Array<{
      domain: string;
      domainId?: number | string;
      status?: string;
      expires?: string;
      renewAuto?: boolean;
      locked?: boolean;
      privacy?: boolean;
      nameServers?: string[];
    }>;
    if (!Array.isArray(items) || items.length === 0) break;

    const batchResults = await Promise.allSettled(
      items
        .filter((item) => {
          const upper = (item.status ?? "ACTIVE").toUpperCase();
          return (
            upper === "ACTIVE" ||
            upper === "LOCKED" ||
            upper === "PENDING_TRANSFER" ||
            upper === "TRANSFERRED_IN"
          );
        })
        .map(async (item) => {
        const fqdn = normalizeDomainFqdn(item.domain);
        let nameservers = (item.nameServers ?? []).map((ns) => ns.toLowerCase());
        if (nameservers.length === 0) {
          const detail = await getGoDaddyDomainDetail(creds, fqdn).catch(() => ({
            nameservers: [] as string[],
            status: (item.status ?? "ACTIVE").toLowerCase(),
          }));
          nameservers = detail.nameservers;
        }
        return {
          fqdn,
          externalDomainId: item.domainId !== undefined ? String(item.domainId) : fqdn,
          status: (item.status ?? "ACTIVE").toLowerCase(),
          expiresAt: item.expires ? new Date(item.expires) : null,
          autoRenew: typeof item.renewAuto === "boolean" ? item.renewAuto : null,
          transferLocked: typeof item.locked === "boolean" ? item.locked : null,
          privacyEnabled: typeof item.privacy === "boolean" ? item.privacy : null,
          nameservers,
          dnssecEnabled: null,
          usesRegistrarDns: nameservers.some((ns) => ns.includes("domaincontrol.com")),
        } satisfies DiscoveredRegistrarDomain;
      }),
    );

    for (const r of batchResults) {
      if (r.status === "fulfilled") {
        results.push(r.value);
      }
    }

    if (items.length < 100) break;
    marker = items[items.length - 1]?.domain;
    if (!marker) break;
  }

  return results;
}

export async function getGoDaddyDomainDetail(
  creds: GoDaddyAuth,
  domain: string,
): Promise<{ nameservers: string[]; status: string }> {
  const fqdn = normalizeDomainFqdn(domain);
  const res = await providerFetch({
    provider: "godaddy",
    url: `${getBaseUrl(creds.environment)}/v1/domains/${encodeURIComponent(fqdn)}`,
    method: "GET",
    headers: buildHeaders(creds),
  });
  const detail = JSON.parse(res.text) as {
    nameServers?: string[];
    status?: string;
  };
  return {
    nameservers: (detail.nameServers ?? []).map((ns) => ns.toLowerCase()),
    status: (detail.status ?? "active").toLowerCase(),
  };
}

export async function listGoDaddyDnsRecords(
  creds: GoDaddyAuth,
  domain: string,
): Promise<DiscoveredDnsRecord[]> {
  const fqdn = normalizeDomainFqdn(domain);
  const res = await providerFetch({
    provider: "godaddy",
    url: `${getBaseUrl(creds.environment)}/v1/domains/${encodeURIComponent(fqdn)}/records`,
    method: "GET",
    headers: buildHeaders(creds),
  });
  const rows = JSON.parse(res.text) as Array<{
    type: string;
    name: string;
    data: string;
    ttl?: number;
    priority?: number;
  }>;

  const out: DiscoveredDnsRecord[] = [];
  for (const row of rows) {
    const upper = row.type.toUpperCase();
    if (!["A", "AAAA", "CNAME", "MX", "TXT", "CAA", "SRV", "NS"].includes(upper)) {
      continue;
    }
    const normalizedName =
      row.name === "@" || row.name === fqdn
        ? fqdn
        : `${row.name.replace(/\.$/, "")}.${fqdn}`.toLowerCase();
    try {
      const checked = validateDnsRecordInput({
        type: upper as DiscoveredDnsRecord["type"],
        name: normalizedName,
        content: row.data,
        ttl: row.ttl ?? 3600,
        priority: row.priority ?? null,
        proxied: false,
      });
      out.push({
        externalRecordId: null,
        type: checked.type,
        name: checked.name,
        content: checked.content,
        ttl: checked.ttl,
        priority: checked.priority,
        proxied: false,
      });
    } catch {
      // Skip malformed legacy SOA/synthetic entries without crashing zone import
    }
  }
  return out;
}

export async function updateGoDaddyNameservers(
  creds: GoDaddyAuth,
  domain: string,
  nameservers: string[],
): Promise<void> {
  const fqdn = normalizeDomainFqdn(domain);
  if (nameservers.length < 2) {
    throw new Error("At least two authoritative nameservers are required.");
  }
  await providerFetch({
    provider: "godaddy",
    url: `${getBaseUrl(creds.environment)}/v1/domains/${encodeURIComponent(fqdn)}`,
    method: "PATCH",
    headers: buildHeaders(creds),
    body: JSON.stringify({
      nameServers: nameservers.map((ns) => normalizeDomainFqdn(ns)),
    }),
  });
}
