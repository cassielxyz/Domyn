import type { ProviderEnvironment } from "@/db/schema";
import { normalizeDomainFqdn, validateDnsRecordInput } from "@/lib/security/validators";
import { ProviderApiError, providerFetch } from "../http-client";
import type {
  DiscoveredDnsRecord,
  DiscoveredRegistrarDomain,
  ProviderVerificationResult,
} from "../types";

export interface NamecomAuth {
  environment: ProviderEnvironment;
  username: string;
  apiToken: string;
}

function getBaseUrl(environment: ProviderEnvironment): string {
  return environment === "sandbox"
    ? "https://api.dev.name.com"
    : "https://api.name.com";
}

function buildHeaders(creds: NamecomAuth): Record<string, string> {
  const encoded = Buffer.from(`${creds.username}:${creds.apiToken}`, "utf8").toString(
    "base64",
  );
  return {
    Authorization: `Basic ${encoded}`,
    Accept: "application/json",
    "Content-Type": "application/json",
  };
}

export async function verifyNamecomCredentials(
  creds: NamecomAuth,
): Promise<ProviderVerificationResult> {
  if (!creds.username.trim() || !creds.apiToken.trim()) {
    return {
      valid: false,
      externalAccountId: null,
      externalAccountName: null,
      scopes: [],
      tokenExpiresAt: null,
      metadata: {},
      errorCode: "MISSING_CREDENTIALS",
      errorMessage: "Name.com username and API token are required.",
    };
  }

  try {
    await providerFetch({
      provider: "namecom",
      url: `${getBaseUrl(creds.environment)}/core/v1/domains?perPage=10&page=1`,
      method: "GET",
      headers: buildHeaders(creds),
    });
    return {
      valid: true,
      externalAccountId: creds.username,
      externalAccountName: `Name.com (${creds.username})`,
      scopes: ["domains:read", "domains:write", "dns:read", "dnssec:manage"],
      tokenExpiresAt: null,
      metadata: {
        environment: creds.environment,
        dnssecApiSupported: true,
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
      errorMessage: apiErr?.message ?? "Name.com verification failed.",
    };
  }
}

export async function listNamecomDomains(
  creds: NamecomAuth,
): Promise<DiscoveredRegistrarDomain[]> {
  const results: DiscoveredRegistrarDomain[] = [];

  for (let page = 1; page <= 20; page++) {
    const res = await providerFetch({
      provider: "namecom",
      url: `${getBaseUrl(creds.environment)}/core/v1/domains?perPage=1000&page=${page}`,
      method: "GET",
      headers: buildHeaders(creds),
    });
    const parsed = JSON.parse(res.text) as {
      domains?: Array<{
        domainName: string;
        nameservers?: string[];
        locked?: boolean;
        autorenewEnabled?: boolean;
        privacyEnabled?: boolean;
        expireDate?: string;
      }>;
      nextPage?: number;
    };

    const items = parsed.domains ?? [];
    for (const item of items) {
      const fqdn = normalizeDomainFqdn(item.domainName);
      const nameservers = (item.nameservers ?? []).map((ns) => ns.toLowerCase());
      const dnssec = await listNamecomDnssec(creds, fqdn).catch(() => []);
      results.push({
        fqdn,
        externalDomainId: fqdn,
        status: "active",
        expiresAt: item.expireDate ? new Date(item.expireDate) : null,
        autoRenew:
          typeof item.autorenewEnabled === "boolean" ? item.autorenewEnabled : null,
        transferLocked: typeof item.locked === "boolean" ? item.locked : null,
        privacyEnabled:
          typeof item.privacyEnabled === "boolean" ? item.privacyEnabled : null,
        nameservers,
        dnssecEnabled: dnssec.length > 0,
        usesRegistrarDns: nameservers.some((ns) => ns.includes("name.com")),
      });
    }

    if (!parsed.nextPage || items.length === 0) break;
  }

  return results;
}

export async function listNamecomDnsRecords(
  creds: NamecomAuth,
  domain: string,
): Promise<DiscoveredDnsRecord[]> {
  const fqdn = normalizeDomainFqdn(domain);
  const out: DiscoveredDnsRecord[] = [];

  for (let page = 1; page <= 10; page++) {
    const res = await providerFetch({
      provider: "namecom",
      url: `${getBaseUrl(creds.environment)}/core/v1/domains/${encodeURIComponent(fqdn)}/records?perPage=1000&page=${page}`,
      method: "GET",
      headers: buildHeaders(creds),
    });
    const parsed = JSON.parse(res.text) as {
      records?: Array<{
        id?: number;
        host?: string;
        fqdn?: string;
        type: string;
        answer: string;
        ttl?: number;
        priority?: number;
      }>;
      nextPage?: number;
    };

    for (const row of parsed.records ?? []) {
      const upper = row.type.toUpperCase();
      if (!["A", "AAAA", "CNAME", "MX", "TXT", "CAA", "SRV", "NS"].includes(upper)) {
        continue;
      }
      const name = row.fqdn
        ? row.fqdn.replace(/\.$/, "").toLowerCase()
        : row.host
          ? `${row.host}.${fqdn}`.toLowerCase()
          : fqdn;
      try {
        const checked = validateDnsRecordInput({
          type: upper as DiscoveredDnsRecord["type"],
          name,
          content: row.answer,
          ttl: row.ttl ?? 300,
          priority: row.priority ?? null,
          proxied: false,
        });
        out.push({
          externalRecordId: row.id !== undefined ? String(row.id) : null,
          type: checked.type,
          name: checked.name,
          content: checked.content,
          ttl: checked.ttl,
          priority: checked.priority,
          proxied: false,
        });
      } catch {
        // Ignore unmappable vendor records
      }
    }

    if (!parsed.nextPage) break;
  }

  return out;
}

export async function updateNamecomNameservers(
  creds: NamecomAuth,
  domain: string,
  nameservers: string[],
): Promise<void> {
  const fqdn = normalizeDomainFqdn(domain);
  await providerFetch({
    provider: "namecom",
    url: `${getBaseUrl(creds.environment)}/core/v1/domains/${encodeURIComponent(fqdn)}:setNameservers`,
    method: "POST",
    headers: buildHeaders(creds),
    body: JSON.stringify({
      nameservers: nameservers.map((ns) => normalizeDomainFqdn(ns)),
    }),
  });
}

export async function listNamecomDnssec(
  creds: NamecomAuth,
  domain: string,
): Promise<Array<{ keyTag: number; algorithm: number; digestType: number; digest: string }>> {
  const fqdn = normalizeDomainFqdn(domain);
  const res = await providerFetch({
    provider: "namecom",
    url: `${getBaseUrl(creds.environment)}/core/v1/domains/${encodeURIComponent(fqdn)}/dnssec`,
    method: "GET",
    headers: buildHeaders(creds),
  });
  const parsed = JSON.parse(res.text) as {
    dnssec?: Array<{
      keyTag: number;
      algorithm: number;
      digestType: number;
      digest: string;
    }>;
  };
  return parsed.dnssec ?? [];
}

export async function deleteNamecomDnssecKey(
  creds: NamecomAuth,
  domain: string,
  keyTag: number,
): Promise<void> {
  const fqdn = normalizeDomainFqdn(domain);
  await providerFetch({
    provider: "namecom",
    url: `${getBaseUrl(creds.environment)}/core/v1/domains/${encodeURIComponent(fqdn)}/dnssec/${keyTag}`,
    method: "DELETE",
    headers: buildHeaders(creds),
  });
}
