import type {
  ProviderAuthMethod,
  ProviderEnvironment,
  ProviderType,
} from "@/db/schema";
import type { DnsRecordType } from "@/lib/security/validators";

export type ProviderCredentialPayload =
  | {
      provider: "godaddy";
      environment: ProviderEnvironment;
      authMethod: "pat" | "sso_key";
      apiKey?: string;
      apiSecret?: string;
      accessToken?: string;
    }
  | {
      provider: "namecheap";
      environment: ProviderEnvironment;
      authMethod: "api_key";
      apiUser: string;
      apiKey: string;
      userName: string;
      clientIp: string;
    }
  | {
      provider: "namecom";
      environment: ProviderEnvironment;
      authMethod: "basic";
      username: string;
      apiToken: string;
    }
  | {
      provider: "cloudflare";
      environment: "production";
      authMethod: "pat";
      apiToken: string;
      accountId?: string;
    }
  | {
      provider: "vercel";
      environment: "production";
      authMethod: "pat" | "oauth";
      accessToken: string;
      defaultTeamId?: string;
    };

export interface ProviderVerificationResult {
  valid: boolean;
  externalAccountId: string | null;
  externalAccountName: string | null;
  scopes: string[];
  tokenExpiresAt: Date | null;
  metadata: Record<string, unknown>;
  errorCode?: string;
  errorMessage?: string;
}

export interface DiscoveredRegistrarDomain {
  fqdn: string;
  externalDomainId: string | null;
  status: string;
  expiresAt: Date | null;
  autoRenew: boolean | null;
  transferLocked: boolean | null;
  privacyEnabled: boolean | null;
  nameservers: string[];
  dnssecEnabled: boolean | null;
  usesRegistrarDns: boolean;
}

export interface DiscoveredDnsRecord {
  externalRecordId: string | null;
  type: DnsRecordType;
  name: string;
  content: string;
  ttl: number;
  priority: number | null;
  proxied: boolean;
}

export interface CloudflareZoneInfo {
  cfZoneId: string;
  cfAccountId: string;
  name: string;
  status: "initializing" | "pending" | "active" | "moved" | "deleted";
  nameServers: string[];
  originalNameServers: string[];
  planName: string;
}

export interface CloudflareSslInfo {
  sslMode: "off" | "flexible" | "full" | "strict";
  minTlsVersion: string;
  alwaysUseHttps: boolean;
  edgeCertStatus: string;
}

export interface VercelTeamInfo {
  vercelTeamId: string;
  slug: string;
  name: string;
}

export interface VercelProjectInfo {
  externalProjectId: string;
  name: string;
  framework: string | null;
  productionUrl: string | null;
  vercelTeamId: string | null;
}

export interface VercelDomainAttachment {
  name: string;
  apexName: string;
  projectId: string;
  verified: boolean;
  redirect: string | null;
  redirectStatusCode: number | null;
  verification: Array<{
    type: string;
    domain: string;
    value: string;
    reason?: string;
  }>;
}

export interface VercelDomainConfig {
  configuredBy: string | null;
  misconfigured: boolean;
  recommendedIPv4: Array<{ rank: number; value: string[] }>;
  recommendedCNAME: Array<{ rank: number; value: string }>;
  acceptedChallenges: string[];
}

export interface ProviderMetadataSpec {
  provider: ProviderType;
  displayName: string;
  category: "registrar" | "dns_edge" | "deployment";
  supportedAuthMethods: ProviderAuthMethod[];
  supportsSandbox: boolean;
  supportsDnssecApi: boolean;
  supportsNameserverUpdate: boolean;
  requiredScopesSummary: string[];
  limitations: string[];
}
