import { XMLParser } from "fast-xml-parser";
import type { ProviderEnvironment } from "@/db/schema";
import {
  isValidIpv4,
  normalizeDomainFqdn,
  validateDnsRecordInput,
} from "@/lib/security/validators";
import { ProviderApiError, providerFetch } from "../http-client";
import type {
  DiscoveredDnsRecord,
  DiscoveredRegistrarDomain,
  ProviderVerificationResult,
} from "../types";

export interface NamecheapAuth {
  environment: ProviderEnvironment;
  apiUser: string;
  apiKey: string;
  userName: string;
  clientIp: string;
}

// ASVS 1.5 / 12.1: Disable external entity processing to prevent XXE on XML responses.
const safeXmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  processEntities: false,
  allowBooleanAttributes: true,
});

function getEndpoint(environment: ProviderEnvironment): string {
  return environment === "sandbox"
    ? "https://api.sandbox.namecheap.com/xml.response"
    : "https://api.namecheap.com/xml.response";
}

function splitSldTld(domain: string): { sld: string; tld: string } {
  const fqdn = normalizeDomainFqdn(domain);
  const idx = fqdn.indexOf(".");
  if (idx <= 0) {
    throw new Error("Domain must include SLD and TLD.");
  }
  return {
    sld: fqdn.slice(0, idx),
    tld: fqdn.slice(idx + 1),
  };
}

function asArray<T>(val: T | T[] | undefined | null): T[] {
  if (!val) return [];
  return Array.isArray(val) ? val : [val];
}

async function callNamecheapXml(
  creds: NamecheapAuth,
  command: string,
  params: Record<string, string> = {},
  method: "GET" | "POST" = "GET",
): Promise<Record<string, unknown>> {
  const form = new URLSearchParams({
    ApiUser: creds.apiUser,
    ApiKey: creds.apiKey,
    UserName: creds.userName || creds.apiUser,
    ClientIp: creds.clientIp,
    Command: command,
    ...params,
  });

  const base = getEndpoint(creds.environment);
  const res =
    method === "POST"
      ? await providerFetch({
          provider: "namecheap",
          url: base,
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: form.toString(),
        })
      : await providerFetch({
          provider: "namecheap",
          url: `${base}?${form.toString()}`,
          method: "GET",
        });

  const parsed = safeXmlParser.parse(res.text) as {
    ApiResponse?: {
      "@_Status"?: string;
      Errors?: { Error?: { "@_Number"?: string; "#text"?: string } | Array<{ "@_Number"?: string; "#text"?: string }> };
      CommandResponse?: Record<string, unknown>;
    };
  };

  const apiRes = parsed.ApiResponse;
  if (!apiRes || apiRes["@_Status"] !== "OK") {
    const firstErr = asArray(apiRes?.Errors?.Error)[0];
    const errNum = String(firstErr?.["@_Number"] ?? "NAMECHEAP_ERROR");
    const errMsg = String(
      firstErr?.["#text"] ?? "Namecheap returned an error response.",
    );
    const isIpBlock = errNum === "1011150" || errNum === "1017105";
    throw new ProviderApiError({
      provider: "namecheap",
      statusCode: isIpBlock ? 403 : 400,
      code: isIpBlock ? "IP_NOT_WHITELISTED" : `NC_${errNum}`,
      message: isIpBlock
        ? `Namecheap rejected ClientIp ${creds.clientIp}: whitelist this IPv4 in Namecheap API Access settings.`
        : errMsg,
      retryable: false,
    });
  }

  return apiRes.CommandResponse ?? {};
}

export async function verifyNamecheapCredentials(
  creds: NamecheapAuth,
): Promise<ProviderVerificationResult> {
  if (!creds.apiUser.trim() || !creds.apiKey.trim()) {
    return {
      valid: false,
      externalAccountId: null,
      externalAccountName: null,
      scopes: [],
      tokenExpiresAt: null,
      metadata: {},
      errorCode: "MISSING_CREDENTIALS",
      errorMessage: "Namecheap ApiUser and ApiKey are required.",
    };
  }
  if (!isValidIpv4(creds.clientIp)) {
    return {
      valid: false,
      externalAccountId: null,
      externalAccountName: null,
      scopes: [],
      tokenExpiresAt: null,
      metadata: {},
      errorCode: "INVALID_CLIENT_IP",
      errorMessage: "Namecheap requires a valid whitelisted public IPv4 address.",
    };
  }

  try {
    await callNamecheapXml(creds, "namecheap.domains.getList", {
      Page: "1",
      PageSize: "10",
    });
    return {
      valid: true,
      externalAccountId: creds.userName || creds.apiUser,
      externalAccountName: `Namecheap (${creds.apiUser})`,
      scopes: ["domains.getList", "domains.getInfo", "domains.dns.*"],
      tokenExpiresAt: null,
      metadata: {
        clientIp: creds.clientIp,
        environment: creds.environment,
        dnssecApiSupported: false,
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
      metadata: { clientIp: creds.clientIp },
      errorCode: apiErr?.code ?? "VERIFY_FAILED",
      errorMessage: apiErr?.message ?? "Namecheap credential verification failed.",
    };
  }
}

export async function listNamecheapDomains(
  creds: NamecheapAuth,
): Promise<DiscoveredRegistrarDomain[]> {
  const domains: DiscoveredRegistrarDomain[] = [];

  for (let page = 1; page <= 20; page++) {
    const resp = await callNamecheapXml(creds, "namecheap.domains.getList", {
      ListType: "ALL",
      Page: String(page),
      PageSize: "100",
    });
    const listResult = resp.DomainGetListResult as
      | { Domain?: Record<string, string> | Array<Record<string, string>> }
      | undefined;
    const rows = asArray(listResult?.Domain);
    if (rows.length === 0) break;

    for (const row of rows) {
      const isExpired =
        String(row["@_IsExpired"] ?? "false").toLowerCase() === "true";
      if (isExpired) continue;
      const fqdn = normalizeDomainFqdn(String(row["@_Name"] ?? ""));
      if (!fqdn) continue;
      const usesOurDns = String(row["@_IsOurDNS"] ?? "false").toLowerCase() === "true";
      const nsList = await getNamecheapNameservers(creds, fqdn).catch(() => []);
      domains.push({
        fqdn,
        externalDomainId: row["@_ID"] ?? fqdn,
        status: "active",
        expiresAt: row["@_Expires"] ? new Date(row["@_Expires"]) : null,
        autoRenew: String(row["@_AutoRenew"] ?? "false").toLowerCase() === "true",
        transferLocked: String(row["@_IsLocked"] ?? "false").toLowerCase() === "true",
        privacyEnabled:
          String(row["@_WhoisGuard"] ?? "").toUpperCase() === "ENABLED",
        nameservers: nsList,
        dnssecEnabled: null,
        usesRegistrarDns: usesOurDns,
      });
    }

    if (rows.length < 100) break;
  }

  return domains;
}

export async function getNamecheapNameservers(
  creds: NamecheapAuth,
  domain: string,
): Promise<string[]> {
  const { sld, tld } = splitSldTld(domain);
  const resp = await callNamecheapXml(creds, "namecheap.domains.dns.getList", {
    SLD: sld,
    TLD: tld,
  });
  const dnsResult = resp.DomainDNSGetListResult as
    | { Nameserver?: string | string[] }
    | undefined;
  return asArray(dnsResult?.Nameserver).map((ns) => String(ns).toLowerCase());
}

export async function listNamecheapHostRecords(
  creds: NamecheapAuth,
  domain: string,
): Promise<DiscoveredDnsRecord[]> {
  const fqdn = normalizeDomainFqdn(domain);
  const { sld, tld } = splitSldTld(fqdn);
  const resp = await callNamecheapXml(creds, "namecheap.domains.dns.getHosts", {
    SLD: sld,
    TLD: tld,
  });
  const hostsResult = resp.DomainDNSGetHostsResult as
    | {
        "@_IsUsingOurDNS"?: string;
        host?: Record<string, string> | Array<Record<string, string>>;
      }
    | undefined;
  if (String(hostsResult?.["@_IsUsingOurDNS"] ?? "false").toLowerCase() !== "true") {
    return [];
  }

  const out: DiscoveredDnsRecord[] = [];
  for (const h of asArray(hostsResult?.host)) {
    const type = String(h["@_Type"] ?? "").toUpperCase();
    if (!["A", "AAAA", "CNAME", "MX", "TXT", "CAA", "SRV", "NS"].includes(type)) {
      continue;
    }
    const hostLabel = String(h["@_Name"] ?? "@").trim().toLowerCase();
    const fullName =
      hostLabel === "@" || hostLabel === fqdn ? fqdn : `${hostLabel}.${fqdn}`;
    try {
      const checked = validateDnsRecordInput({
        type: type as DiscoveredDnsRecord["type"],
        name: fullName,
        content: String(h["@_Address"] ?? ""),
        ttl: Number(h["@_TTL"] ?? 1800),
        priority: h["@_MXPref"] ? Number(h["@_MXPref"]) : null,
        proxied: false,
      });
      out.push({
        externalRecordId: h["@_HostId"] ?? null,
        type: checked.type,
        name: checked.name,
        content: checked.content,
        ttl: checked.ttl,
        priority: checked.priority,
        proxied: false,
      });
    } catch {
      // Skip Namecheap synthetic redirect/parking records (URL, URL301) safely
    }
  }
  return out;
}

export async function updateNamecheapCustomNameservers(
  creds: NamecheapAuth,
  domain: string,
  nameservers: string[],
): Promise<void> {
  const { sld, tld } = splitSldTld(domain);
  if (nameservers.length < 2) {
    throw new Error("At least two custom nameservers are required.");
  }
  await callNamecheapXml(
    creds,
    "namecheap.domains.dns.setCustom",
    {
      SLD: sld,
      TLD: tld,
      Nameservers: nameservers.map((ns) => normalizeDomainFqdn(ns)).join(","),
    },
    "POST",
  );
}
