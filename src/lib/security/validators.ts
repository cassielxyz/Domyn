import { domainToASCII } from "node:url";
import net from "node:net";
import { z } from "zod";

// ASVS 12.1.1 / 2.2.1: Strict allowlist validation for domain FQDNs, DNS targets, and outbound URLs.

const FQDN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const IPV4_RE = /^(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

export const OFFICIAL_PROVIDER_ORIGINS = new Set<string>([
  "https://api.godaddy.com",
  "https://api.ote-godaddy.com",
  "https://api.namecheap.com",
  "https://api.sandbox.namecheap.com",
  "https://api.name.com",
  "https://api.dev.name.com",
  "https://api.cloudflare.com",
  "https://api.vercel.com",
]);

export const DNS_RECORD_TYPES = [
  "A",
  "AAAA",
  "CNAME",
  "MX",
  "TXT",
  "CAA",
  "SRV",
  "NS",
] as const;

export type DnsRecordType = (typeof DNS_RECORD_TYPES)[number];

/**
 * Normalizes and validates an apex domain or hostname into ASCII punycode.
 * Rejects wildcards unless explicitly permitted, trailing slashes, ports, or schemes.
 */
export function normalizeDomainFqdn(
  raw: string,
  options: { allowWildcard?: boolean; minLabels?: number } = {},
): string {
  const { allowWildcard = false, minLabels = 2 } = options;
  const trimmed = raw.trim().replace(/\.+$/, "").toLowerCase();
  if (!trimmed || trimmed.length > 253) {
    throw new Error("Domain must be between 1 and 253 characters.");
  }
  if (/[\s/\\:?#@]/.test(trimmed)) {
    throw new Error("Domain contains invalid characters.");
  }

  let prefix = "";
  let hostPart = trimmed;
  if (trimmed.startsWith("*.")) {
    if (!allowWildcard) {
      throw new Error("Wildcard domain names are not permitted here.");
    }
    prefix = "*.";
    hostPart = trimmed.slice(2);
  }

  const ascii = domainToASCII(hostPart);
  if (!ascii || ascii.length > 253) {
    throw new Error("Domain failed punycode normalization.");
  }

  const labels = ascii.split(".");
  if (labels.length < minLabels) {
    throw new Error("Domain must contain a valid hostname and TLD.");
  }
  for (const label of labels) {
    // Allow underscore-prefixed DNS service/verification labels (e.g. _vercel, _dmarc, _domainkey)
    const normalizedLabel = label.startsWith("_") ? label.slice(1) : label;
    if (!normalizedLabel || !FQDN_LABEL_RE.test(normalizedLabel)) {
      throw new Error(`Invalid DNS label: "${label}".`);
    }
  }

  // TLD cannot be all-numeric
  const tld = labels[labels.length - 1];
  if (!tld || /^\d+$/.test(tld)) {
    throw new Error("Top-level domain cannot be numeric.");
  }

  return `${prefix}${ascii}`;
}

export function validateSubdomainLabel(raw: string): string {
  const label = raw.trim().toLowerCase();
  if (!label || label.length > 63) {
    throw new Error("Subdomain label must be between 1 and 63 characters.");
  }
  if (label === "@" || label.includes(".") || !FQDN_LABEL_RE.test(label)) {
    throw new Error(
      "Subdomain label must contain only lowercase letters, numbers, and interior hyphens.",
    );
  }
  return label;
}

export function isValidIpv4(value: string): boolean {
  return IPV4_RE.test(value.trim());
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) {
    const parts = ip.split(".").map(Number);
    const [a, b] = parts;
    if (a === undefined || b === undefined) return true;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true; // Cloud metadata 169.254.169.254
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // Multicast / reserved
    return false;
  }
  if (version === 6) {
    const lower = ip.toLowerCase();
    if (lower === "::1" || lower === "::") return true;
    if (lower.startsWith("fe80:") || lower.startsWith("fc") || lower.startsWith("fd")) {
      return true;
    }
    return false;
  }
  return true;
}

/**
 * ASVS 13.2.4: Restrict outbound HTTP targets to hardcoded official HTTPS provider origins.
 */
export function assertAllowedProviderUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Malformed provider URL.");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("Outbound provider connections must use HTTPS.");
  }
  if (!OFFICIAL_PROVIDER_ORIGINS.has(parsed.origin)) {
    throw new Error(`Disallowed outbound origin: ${parsed.origin}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error("Credentials must not be embedded in provider URLs.");
  }
  return parsed;
}

/**
 * Determines whether a DNS record may safely be proxied through Cloudflare.
 * Email, verification, ACME, CAA, NS, SRV, and TXT records are never proxy-eligible.
 */
export function isCloudflareProxyEligible(record: {
  type: DnsRecordType | string;
  name: string;
  content?: string;
}): boolean {
  const upperType = record.type.toUpperCase();
  if (upperType !== "A" && upperType !== "AAAA" && upperType !== "CNAME") {
    return false;
  }
  const lowerName = record.name.trim().toLowerCase();
  const lowerContent = (record.content ?? "").trim().toLowerCase();

  const blockedPrefixes = [
    "_vercel",
    "_acme-challenge",
    "_dmarc",
    "_domainkey",
    "mail.",
    "smtp.",
    "imap.",
    "pop.",
    "pop3.",
    "webmail.",
    "autoconfig.",
    "autodiscover.",
  ];
  if (
    blockedPrefixes.some(
      (prefix) => lowerName === prefix.replace(/\.$/, "") || lowerName.startsWith(prefix),
    )
  ) {
    return false;
  }
  if (lowerName.includes("._domainkey") || lowerContent.includes("dkim")) {
    return false;
  }
  return true;
}

export function validateDnsRecordInput(input: {
  type: DnsRecordType;
  name: string;
  content: string;
  ttl: number;
  priority?: number | null;
  proxied?: boolean;
}): {
  type: DnsRecordType;
  name: string;
  content: string;
  ttl: number;
  priority: number | null;
  proxied: boolean;
} {
  const nameRaw = input.name.trim().toLowerCase();
  const content = input.content.trim();
  if (!nameRaw || nameRaw.length > 253) {
    throw new Error("DNS record name is required.");
  }
  if (/[\r\n]/.test(nameRaw) || /[\r\n]/.test(content)) {
    throw new Error("DNS record fields must not contain control characters.");
  }
  if (nameRaw !== "@") {
    normalizeDomainFqdn(nameRaw, { allowWildcard: true, minLabels: 1 });
  }

  switch (input.type) {
    case "A":
      if (!isValidIpv4(content) || isPrivateOrReservedIp(content)) {
        throw new Error("A record must target a valid public IPv4 address.");
      }
      break;
    case "AAAA":
      if (net.isIPv6(content) === false || isPrivateOrReservedIp(content)) {
        throw new Error("AAAA record must target a valid public IPv6 address.");
      }
      break;
    case "CNAME":
    case "NS":
    case "MX":
      normalizeDomainFqdn(content, { allowWildcard: false, minLabels: 2 });
      break;
    case "TXT":
      if (!content || content.length > 4096) {
        throw new Error("TXT record content must be between 1 and 4096 characters.");
      }
      break;
    case "CAA":
      if (!/^\d{1,3}\s+(issue|issuewild|iodef)\s+".+"$/.test(content)) {
        throw new Error('CAA record must match `<flags> <tag> "<value>"`.');
      }
      break;
    case "SRV":
      if (!/^\d+\s+\d+\s+\S+$/.test(content)) {
        throw new Error("SRV record content must contain weight, port, and target.");
      }
      break;
  }

  const ttl = input.ttl === 1 ? 1 : Math.min(Math.max(Math.trunc(input.ttl), 60), 86400);
  const priority =
    input.type === "MX" || input.type === "SRV"
      ? Math.min(Math.max(Math.trunc(input.priority ?? 10), 0), 65535)
      : null;

  const eligible = isCloudflareProxyEligible({
    type: input.type,
    name: nameRaw,
    content,
  });
  if (input.proxied && !eligible) {
    throw new Error(
      `Cloudflare proxying is unsafe and blocked for ${input.type} record "${nameRaw}".`,
    );
  }

  return {
    type: input.type,
    name: nameRaw,
    content,
    ttl,
    priority,
    proxied: Boolean(input.proxied && eligible),
  };
}

// ASVS 6.2.4: Screen commonly breached / weak passwords locally before hashing.
const TOP_BREACHED_PASSWORDS = new Set([
  "123456789012",
  "password1234",
  "qwertyuiop12",
  "administrator",
  "letmein12345",
  "welcome12345",
  "domyn1234567",
  "iloveyou1234",
  "111111111111",
  "000000000000",
]);

export const passwordSchema = z
  .string()
  .min(12, "Password must be at least 12 characters long.")
  .max(128, "Password must be at most 128 characters long.")
  .refine(
    (val) => !TOP_BREACHED_PASSWORDS.has(val.toLowerCase()),
    "Choose a stronger password that is not on common breach lists.",
  );

export const domainFqdnSchema = z
  .string()
  .trim()
  .transform((val, ctx) => {
    try {
      return normalizeDomainFqdn(val);
    } catch (err) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: err instanceof Error ? err.message : "Invalid domain name.",
      });
      return z.NEVER;
    }
  });
