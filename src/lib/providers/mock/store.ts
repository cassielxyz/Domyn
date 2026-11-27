import { isValidIpv4, normalizeDomainFqdn } from "@/lib/security/validators";
import { ProviderApiError } from "../http-client";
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
} from "../types";

interface MockWorkspaceState {
  godaddyDomains: DiscoveredRegistrarDomain[];
  namecheapDomains: DiscoveredRegistrarDomain[];
  namecomDomains: DiscoveredRegistrarDomain[];
  registrarRecords: Map<string, DiscoveredDnsRecord[]>;
  namecomDnssec: Map<string, Array<{ keyTag: number; algorithm: number; digestType: number; digest: string }>>;
  cloudflareZones: Map<string, CloudflareZoneInfo>;
  cloudflareRecords: Map<string, DiscoveredDnsRecord[]>;
  cloudflareSsl: Map<string, CloudflareSslInfo>;
  vercelTeams: VercelTeamInfo[];
  vercelProjects: VercelProjectInfo[];
  vercelAttachments: Map<string, VercelDomainAttachment[]>;
  vercelDomainConfigs: Map<string, VercelDomainConfig>;
}

const globalMockCache = globalThis as unknown as {
  __domynMockStores?: Map<string, MockWorkspaceState>;
};

function daysFromNow(days: number): Date {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
}

function createInitialMockState(): MockWorkspaceState {
  const cfZones = new Map<string, CloudflareZoneInfo>();
  cfZones.set("acmecloud.io", {
    cfZoneId: "cf_zone_acmecloud",
    cfAccountId: "cf_acc_domyn_01",
    name: "acmecloud.io",
    status: "active",
    nameServers: ["aria.ns.cloudflare.com", "noah.ns.cloudflare.com"],
    originalNameServers: ["ns01.domaincontrol.com", "ns02.domaincontrol.com"],
    planName: "Pro Website",
  });

  const cfRecords = new Map<string, DiscoveredDnsRecord[]>();
  cfRecords.set("cf_zone_acmecloud", [
    {
      externalRecordId: "cf_rec_1",
      type: "A",
      name: "acmecloud.io",
      content: "76.76.21.21",
      ttl: 1,
      priority: null,
      proxied: false,
    },
    {
      externalRecordId: "cf_rec_2",
      type: "CNAME",
      name: "www.acmecloud.io",
      content: "cname.vercel-dns.com",
      ttl: 1,
      priority: null,
      proxied: false,
    },
    {
      externalRecordId: "cf_rec_3",
      type: "MX",
      name: "acmecloud.io",
      content: "aspmx.l.google.com",
      ttl: 3600,
      priority: 1,
      proxied: false,
    },
    {
      externalRecordId: "cf_rec_4",
      type: "TXT",
      name: "acmecloud.io",
      content: "v=spf1 include:_spf.google.com ~all",
      ttl: 3600,
      priority: null,
      proxied: false,
    },
  ]);

  const cfSsl = new Map<string, CloudflareSslInfo>();
  cfSsl.set("cf_zone_acmecloud", {
    sslMode: "strict",
    minTlsVersion: "1.2",
    alwaysUseHttps: true,
    edgeCertStatus: "active",
  });

  const registrarRecords = new Map<string, DiscoveredDnsRecord[]>();
  registrarRecords.set("launchcraft.dev", [
    {
      externalRecordId: "gd_rec_1",
      type: "A",
      name: "launchcraft.dev",
      content: "198.51.100.24",
      ttl: 600,
      priority: null,
      proxied: false,
    },
    {
      externalRecordId: "gd_rec_2",
      type: "CNAME",
      name: "www.launchcraft.dev",
      content: "launchcraft.dev",
      ttl: 600,
      priority: null,
      proxied: false,
    },
    {
      externalRecordId: "gd_rec_3",
      type: "MX",
      name: "launchcraft.dev",
      content: "mail.launchcraft.dev",
      ttl: 3600,
      priority: 10,
      proxied: false,
    },
    {
      externalRecordId: "gd_rec_4",
      type: "TXT",
      name: "launchcraft.dev",
      content: "v=spf1 mx ~all",
      ttl: 3600,
      priority: null,
      proxied: false,
    },
    {
      externalRecordId: "gd_rec_5",
      type: "TXT",
      name: "_dmarc.launchcraft.dev",
      content: "v=DMARC1; p=quarantine",
      ttl: 3600,
      priority: null,
      proxied: false,
    },
  ]);
  registrarRecords.set("atlasmail.org", [
    {
      externalRecordId: "nc_rec_1",
      type: "A",
      name: "atlasmail.org",
      content: "203.0.113.42",
      ttl: 1800,
      priority: null,
      proxied: false,
    },
    {
      externalRecordId: "nc_rec_2",
      type: "MX",
      name: "atlasmail.org",
      content: "mx1.privateemail.com",
      ttl: 1800,
      priority: 10,
      proxied: false,
    },
  ]);
  registrarRecords.set("studioforge.co", [
    {
      externalRecordId: "nc_rec_3",
      type: "A",
      name: "studioforge.co",
      content: "198.51.100.88",
      ttl: 1800,
      priority: null,
      proxied: false,
    },
  ]);
  registrarRecords.set("veloceapp.net", [
    {
      externalRecordId: "nm_rec_1",
      type: "A",
      name: "veloceapp.net",
      content: "203.0.113.105",
      ttl: 300,
      priority: null,
      proxied: false,
    },
    {
      externalRecordId: "nm_rec_2",
      type: "TXT",
      name: "veloceapp.net",
      content: "google-site-verification=domyn_verified_sample",
      ttl: 300,
      priority: null,
      proxied: false,
    },
  ]);

  const namecomDnssec = new Map<
    string,
    Array<{ keyTag: number; algorithm: number; digestType: number; digest: string }>
  >();
  namecomDnssec.set("veloceapp.net", [
    {
      keyTag: 2371,
      algorithm: 13,
      digestType: 2,
      digest: "A1B2C3D4E5F60718293A4B5C6D7E8F90123456789ABCDEF0123456789ABCDEF0",
    },
  ]);

  const vercelTeams: VercelTeamInfo[] = [
    { vercelTeamId: "team_acme_eng", slug: "acme-engineering", name: "Acme Engineering" },
  ];

  const vercelProjects: VercelProjectInfo[] = [
    {
      externalProjectId: "prj_acme_web",
      name: "acme-web",
      framework: "nextjs",
      productionUrl: "acme-web.vercel.app",
      vercelTeamId: "team_acme_eng",
    },
    {
      externalProjectId: "prj_acme_docs",
      name: "acme-docs",
      framework: "nextjs",
      productionUrl: "acme-docs.vercel.app",
      vercelTeamId: "team_acme_eng",
    },
    {
      externalProjectId: "prj_acme_api",
      name: "acme-api",
      framework: "hono",
      productionUrl: "acme-api.vercel.app",
      vercelTeamId: "team_acme_eng",
    },
    {
      externalProjectId: "prj_launchcraft_site",
      name: "launchcraft-site",
      framework: "nextjs",
      productionUrl: "launchcraft-site.vercel.app",
      vercelTeamId: null,
    },
  ];

  const vercelAttachments = new Map<string, VercelDomainAttachment[]>();
  vercelAttachments.set("prj_acme_web", [
    {
      name: "acmecloud.io",
      apexName: "acmecloud.io",
      projectId: "prj_acme_web",
      verified: true,
      redirect: null,
      redirectStatusCode: null,
      verification: [],
    },
    {
      name: "www.acmecloud.io",
      apexName: "acmecloud.io",
      projectId: "prj_acme_web",
      verified: true,
      redirect: "acmecloud.io",
      redirectStatusCode: 308,
      verification: [],
    },
  ]);

  const vercelDomainConfigs = new Map<string, VercelDomainConfig>();
  vercelDomainConfigs.set("acmecloud.io", {
    configuredBy: "A",
    misconfigured: false,
    recommendedIPv4: [{ rank: 1, value: ["76.76.21.21"] }],
    recommendedCNAME: [{ rank: 1, value: "cname.vercel-dns.com" }],
    acceptedChallenges: ["dns-01", "http-01"],
  });

  return {
    godaddyDomains: [
      {
        fqdn: "acmecloud.io",
        externalDomainId: "gd_101",
        status: "active",
        expiresAt: daysFromNow(180),
        autoRenew: true,
        transferLocked: true,
        privacyEnabled: true,
        nameservers: ["aria.ns.cloudflare.com", "noah.ns.cloudflare.com"],
        dnssecEnabled: false,
        usesRegistrarDns: false,
      },
      {
        fqdn: "launchcraft.dev",
        externalDomainId: "gd_102",
        status: "active",
        expiresAt: daysFromNow(22),
        autoRenew: false,
        transferLocked: true,
        privacyEnabled: true,
        nameservers: ["ns51.domaincontrol.com", "ns52.domaincontrol.com"],
        dnssecEnabled: false,
        usesRegistrarDns: true,
      },
    ],
    namecheapDomains: [
      {
        fqdn: "atlasmail.org",
        externalDomainId: "nc_201",
        status: "active",
        expiresAt: daysFromNow(95),
        autoRenew: true,
        transferLocked: true,
        privacyEnabled: true,
        nameservers: ["dns1.registrar-servers.com", "dns2.registrar-servers.com"],
        dnssecEnabled: true,
        usesRegistrarDns: true,
      },
      {
        fqdn: "studioforge.co",
        externalDomainId: "nc_202",
        status: "active",
        expiresAt: daysFromNow(12),
        autoRenew: true,
        transferLocked: false,
        privacyEnabled: true,
        nameservers: ["dns1.registrar-servers.com", "dns2.registrar-servers.com"],
        dnssecEnabled: false,
        usesRegistrarDns: true,
      },
    ],
    namecomDomains: [
      {
        fqdn: "veloceapp.net",
        externalDomainId: "veloceapp.net",
        status: "active",
        expiresAt: daysFromNow(210),
        autoRenew: true,
        transferLocked: true,
        privacyEnabled: true,
        nameservers: ["ns1.name.com", "ns2.name.com"],
        dnssecEnabled: true,
        usesRegistrarDns: true,
      },
    ],
    registrarRecords,
    namecomDnssec,
    cloudflareZones: cfZones,
    cloudflareRecords: cfRecords,
    cloudflareSsl: cfSsl,
    vercelTeams,
    vercelProjects,
    vercelAttachments,
    vercelDomainConfigs,
  };
}

export function getMockWorkspaceState(workspaceId: string): MockWorkspaceState {
  if (!globalMockCache.__domynMockStores) {
    globalMockCache.__domynMockStores = new Map();
  }
  let state = globalMockCache.__domynMockStores.get(workspaceId);
  if (!state) {
    state = createInitialMockState();
    globalMockCache.__domynMockStores.set(workspaceId, state);
  }
  return state;
}

export function resetMockWorkspaceState(workspaceId?: string): void {
  if (!globalMockCache.__domynMockStores) return;
  if (workspaceId) {
    globalMockCache.__domynMockStores.delete(workspaceId);
  } else {
    globalMockCache.__domynMockStores.clear();
  }
}

export function mockVerifyCredentials(
  payload: ProviderCredentialPayload,
): ProviderVerificationResult {
  switch (payload.provider) {
    case "godaddy": {
      const token =
        payload.authMethod === "pat"
          ? payload.accessToken
          : `${payload.apiKey ?? ""}:${payload.apiSecret ?? ""}`;
      if (!token || token.includes("invalid")) {
        return {
          valid: false,
          externalAccountId: null,
          externalAccountName: null,
          scopes: [],
          tokenExpiresAt: null,
          metadata: {},
          errorCode: "AUTH_FAILED",
          errorMessage: "GoDaddy rejected credentials.",
        };
      }
      return {
        valid: true,
        externalAccountId: `gd_${payload.environment}_acct`,
        externalAccountName:
          payload.environment === "sandbox"
            ? "GoDaddy OTE Sandbox"
            : "GoDaddy Portfolio",
        scopes: ["domains.domain:read", "domains.domain:update", "domains.dns:update"],
        tokenExpiresAt: payload.authMethod === "pat" ? daysFromNow(90) : null,
        metadata: { environment: payload.environment, authMethod: payload.authMethod },
      };
    }
    case "namecheap": {
      if (!payload.apiUser.trim() || !payload.apiKey.trim() || payload.apiKey.includes("invalid")) {
        return {
          valid: false,
          externalAccountId: null,
          externalAccountName: null,
          scopes: [],
          tokenExpiresAt: null,
          metadata: {},
          errorCode: "AUTH_FAILED",
          errorMessage: "Namecheap rejected ApiUser or ApiKey.",
        };
      }
      if (!isValidIpv4(payload.clientIp)) {
        return {
          valid: false,
          externalAccountId: null,
          externalAccountName: null,
          scopes: [],
          tokenExpiresAt: null,
          metadata: {},
          errorCode: "IP_NOT_WHITELISTED",
          errorMessage: "ClientIp must be a valid allowlisted IPv4 address.",
        };
      }
      if (payload.clientIp === "192.0.2.99") {
        return {
          valid: false,
          externalAccountId: null,
          externalAccountName: null,
          scopes: [],
          tokenExpiresAt: null,
          metadata: { clientIp: payload.clientIp },
          errorCode: "IP_NOT_WHITELISTED",
          errorMessage: `Namecheap rejected ClientIp ${payload.clientIp}: whitelist this IPv4 in Namecheap API Access settings.`,
        };
      }
      return {
        valid: true,
        externalAccountId: payload.userName || payload.apiUser,
        externalAccountName: `Namecheap (${payload.apiUser})`,
        scopes: ["domains.getList", "domains.getInfo", "domains.dns.*"],
        tokenExpiresAt: null,
        metadata: {
          clientIp: payload.clientIp,
          environment: payload.environment,
          dnssecApiSupported: false,
        },
      };
    }
    case "namecom": {
      if (!payload.username.trim() || !payload.apiToken.trim() || payload.apiToken.includes("invalid")) {
        return {
          valid: false,
          externalAccountId: null,
          externalAccountName: null,
          scopes: [],
          tokenExpiresAt: null,
          metadata: {},
          errorCode: "AUTH_FAILED",
          errorMessage: "Name.com rejected username or token.",
        };
      }
      return {
        valid: true,
        externalAccountId: payload.username,
        externalAccountName: `Name.com (${payload.username})`,
        scopes: ["domains:read", "domains:write", "dns:read", "dnssec:manage"],
        tokenExpiresAt: null,
        metadata: { environment: payload.environment, dnssecApiSupported: true },
      };
    }
    case "cloudflare": {
      if (!payload.apiToken.trim() || payload.apiToken.includes("invalid")) {
        return {
          valid: false,
          externalAccountId: null,
          externalAccountName: null,
          scopes: [],
          tokenExpiresAt: null,
          metadata: {},
          errorCode: "AUTH_FAILED",
          errorMessage: "Cloudflare Scoped API Token is invalid or revoked.",
        };
      }
      const expiringSoon = payload.apiToken.includes("expiring");
      return {
        valid: true,
        externalAccountId: payload.accountId?.trim() || "cf_acc_domyn_01",
        externalAccountName: "Acme Cloud Edge",
        scopes: [
          "Zone:Read",
          "Zone:Edit",
          "DNS:Read",
          "DNS:Edit",
          "Zone Settings:Edit",
          "SSL and Certificates:Read",
        ],
        tokenExpiresAt: expiringSoon ? daysFromNow(7) : daysFromNow(180),
        metadata: {
          accounts: [{ id: "cf_acc_domyn_01", name: "Acme Cloud Edge" }],
        },
      };
    }
    case "vercel": {
      if (!payload.accessToken.trim() || payload.accessToken.includes("invalid")) {
        return {
          valid: false,
          externalAccountId: null,
          externalAccountName: null,
          scopes: [],
          tokenExpiresAt: null,
          metadata: {},
          errorCode: "AUTH_FAILED",
          errorMessage: "Vercel access token is invalid.",
        };
      }
      return {
        valid: true,
        externalAccountId: "usr_vercel_acme",
        externalAccountName: "Acme Engineering",
        scopes: ["user:read", "teams:read", "projects:read", "domains:read_write"],
        tokenExpiresAt: null,
        metadata: { username: "acme-eng", teamCount: 1 },
      };
    }
  }
}

export function mockUpdateRegistrarNameservers(
  workspaceId: string,
  provider: "godaddy" | "namecheap" | "namecom",
  domain: string,
  nameservers: string[],
  clientIp?: string,
): void {
  const fqdn = normalizeDomainFqdn(domain);
  const state = getMockWorkspaceState(workspaceId);
  if (provider === "namecheap" && clientIp === "192.0.2.99") {
    throw new ProviderApiError({
      provider: "namecheap",
      statusCode: 403,
      code: "IP_NOT_WHITELISTED",
      message: `Namecheap rejected ClientIp ${clientIp}: whitelist this IPv4 in Namecheap API Access settings.`,
    });
  }
  const list =
    provider === "godaddy"
      ? state.godaddyDomains
      : provider === "namecheap"
        ? state.namecheapDomains
        : state.namecomDomains;
  const target = list.find((d) => d.fqdn === fqdn);
  if (!target) {
    throw new ProviderApiError({
      provider,
      statusCode: 404,
      code: "DOMAIN_NOT_FOUND",
      message: `Domain ${fqdn} was not found in ${provider}.`,
    });
  }
  target.nameservers = nameservers.map((ns) => ns.toLowerCase());
  target.usesRegistrarDns = false;
}
