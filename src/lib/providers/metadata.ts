import type { ProviderType } from "@/db/schema";
import type { ProviderMetadataSpec } from "./types";

export const PROVIDER_CATALOG: Record<ProviderType, ProviderMetadataSpec> = {
  godaddy: {
    provider: "godaddy",
    displayName: "GoDaddy",
    category: "registrar",
    supportedAuthMethods: ["pat", "sso_key"],
    supportsSandbox: true,
    supportsDnssecApi: false,
    supportsNameserverUpdate: true,
    requiredScopesSummary: [
      "domains.domain:read",
      "domains.domain:update",
      "domains.dns:read",
      "domains.dns:update",
    ],
    limitations: [
      "Personal Access Tokens (Bearer) are recommended; legacy sso-key credentials are being deprecated.",
      "Bulk availability APIs require 50+ domains (1+ domain suffices for DNS & domain management).",
      "DNSSEC DS removal on external nameservers may require manual GoDaddy Portfolio DNS confirmation.",
    ],
  },
  namecheap: {
    provider: "namecheap",
    displayName: "Namecheap",
    category: "registrar",
    supportedAuthMethods: ["api_key"],
    supportsSandbox: true,
    supportsDnssecApi: false,
    supportsNameserverUpdate: true,
    requiredScopesSummary: [
      "Namecheap API Access enabled",
      "Public IPv4 added to Namecheap IP Allowlist (max 20 IPs)",
    ],
    limitations: [
      "Requires 20+ domains, $50 balance, or $50 spent in the past 2 years for production API access.",
      "Every API request must originate from an allowlisted public IPv4 matching ClientIp.",
      "No public DNSSEC API — active DS records require manual removal in Namecheap Advanced DNS.",
      "setHosts replaces the entire zone; Domyn always performs read-merge-write with snapshot.",
    ],
  },
  namecom: {
    provider: "namecom",
    displayName: "Name.com",
    category: "registrar",
    supportedAuthMethods: ["basic"],
    supportsSandbox: true,
    supportsDnssecApi: true,
    supportsNameserverUpdate: true,
    requiredScopesSummary: [
      "Account Username + API Token (HTTP Basic Auth)",
      "Core API /core/v1 domain & DNS access",
    ],
    limitations: [
      "Rate-limited at 20 requests/second and 3,000 requests/hour across your account.",
      "Sandbox testing requires `-test` username suffix against api.dev.name.com.",
    ],
  },
  cloudflare: {
    provider: "cloudflare",
    displayName: "Cloudflare",
    category: "dns_edge",
    supportedAuthMethods: ["pat", "oauth"],
    supportsSandbox: false,
    supportsDnssecApi: true,
    supportsNameserverUpdate: false,
    requiredScopesSummary: [
      "Account Settings:Read",
      "Zone:Read & Zone:Edit",
      "DNS:Read & DNS:Edit",
      "Zone Settings:Edit & SSL/Certificates:Read",
    ],
    limitations: [
      "Use least-privilege Scoped API Tokens instead of the Global API Key.",
      "Global API budget is 1,200 requests per 5 minutes.",
      "MX, TXT, SRV, CAA, NS, and verification records are never proxied by Domyn.",
    ],
  },
  vercel: {
    provider: "vercel",
    displayName: "Vercel",
    category: "deployment",
    supportedAuthMethods: ["pat", "oauth"],
    supportsSandbox: false,
    supportsDnssecApi: false,
    supportsNameserverUpdate: false,
    requiredScopesSummary: [
      "Read/Write Projects & Domains",
      "Read Teams & Deployments",
    ],
    limitations: [
      "Team-owned projects require teamId scoping on API requests.",
      "Domains active on another Vercel account require a `_vercel` TXT ownership challenge.",
      "Always applies dynamic targets from /v6/domains/{domain}/config rather than static assumptions.",
    ],
  },
};

export const REQUIRED_PROVIDERS: ProviderType[] = [
  "godaddy",
  "cloudflare",
  "vercel",
];

export const OPTIONAL_PROVIDERS: ProviderType[] = [
  "namecheap",
  "namecom",
];

export const PROVIDER_ORDER: ProviderType[] = [
  ...REQUIRED_PROVIDERS,
  ...OPTIONAL_PROVIDERS,
];

export function isRequiredProvider(provider: ProviderType): boolean {
  return REQUIRED_PROVIDERS.includes(provider);
}
