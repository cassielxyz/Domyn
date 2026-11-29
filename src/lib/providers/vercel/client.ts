import { normalizeDomainFqdn } from "@/lib/security/validators";
import { ProviderApiError, providerFetch } from "../http-client";
import type {
  ProviderVerificationResult,
  VercelDomainAttachment,
  VercelDomainConfig,
  VercelProjectInfo,
  VercelTeamInfo,
} from "../types";

export interface VercelAuth {
  accessToken: string;
  defaultTeamId?: string;
}

const VERCEL_BASE = "https://api.vercel.com";

function buildHeaders(creds: VercelAuth): Record<string, string> {
  return {
    Authorization: `Bearer ${creds.accessToken}`,
    Accept: "application/json",
    "Content-Type": "application/json",
  };
}

function withTeam(path: string, teamId?: string | null): string {
  const url = new URL(`${VERCEL_BASE}${path}`);
  if (teamId) {
    url.searchParams.set("teamId", teamId);
  }
  return url.toString();
}

export async function verifyVercelCredentials(
  creds: VercelAuth,
): Promise<ProviderVerificationResult> {
  if (!creds.accessToken.trim()) {
    return {
      valid: false,
      externalAccountId: null,
      externalAccountName: null,
      scopes: [],
      tokenExpiresAt: null,
      metadata: {},
      errorCode: "MISSING_TOKEN",
      errorMessage: "Vercel Access Token is required.",
    };
  }

  try {
    const userRes = await providerFetch({
      provider: "vercel",
      url: `${VERCEL_BASE}/v2/user`,
      method: "GET",
      headers: buildHeaders(creds),
    });
    const parsedUser = JSON.parse(userRes.text) as {
      user: { id: string; username: string; email?: string; name?: string };
    };
    const teams = await listVercelTeams(creds).catch(() => []);
    return {
      valid: true,
      externalAccountId: parsedUser.user.id,
      externalAccountName:
        parsedUser.user.name ?? parsedUser.user.username ?? "Vercel Account",
      scopes: ["user:read", "teams:read", "projects:read", "domains:read_write"],
      tokenExpiresAt: null,
      metadata: {
        username: parsedUser.user.username,
        teamCount: teams.length,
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
      errorMessage: apiErr?.message ?? "Vercel credential verification failed.",
    };
  }
}

export async function listVercelTeams(creds: VercelAuth): Promise<VercelTeamInfo[]> {
  const res = await providerFetch({
    provider: "vercel",
    url: `${VERCEL_BASE}/v2/teams?limit=100`,
    method: "GET",
    headers: buildHeaders(creds),
    timeoutMs: 6000,
    maxRetries: 1,
  });
  const parsed = JSON.parse(res.text) as {
    teams?: Array<{ id: string; slug: string; name: string }>;
  };
  return (parsed.teams ?? []).map((t) => ({
    vercelTeamId: t.id,
    slug: t.slug,
    name: t.name,
  }));
}

export async function listVercelAccountDomains(
  creds: VercelAuth,
  teamId?: string | null,
): Promise<Array<{ name: string; expiresAt: Date | null }>> {
  const res = await providerFetch({
    provider: "vercel",
    url: withTeam("/v5/domains?limit=100", teamId),
    method: "GET",
    headers: buildHeaders(creds),
    timeoutMs: 6000,
    maxRetries: 1,
  });
  const parsed = JSON.parse(res.text) as {
    domains?: Array<{ name: string; expiresAt?: number | null }>;
  };
  return (parsed.domains ?? []).map((d) => ({
    name: normalizeDomainFqdn(d.name),
    expiresAt: typeof d.expiresAt === "number" ? new Date(d.expiresAt) : null,
  }));
}

export async function listVercelProjects(
  creds: VercelAuth,
  teamId?: string | null,
): Promise<VercelProjectInfo[]> {
  const res = await providerFetch({
    provider: "vercel",
    url: withTeam("/v9/projects?limit=100", teamId),
    method: "GET",
    headers: buildHeaders(creds),
    timeoutMs: 6000,
    maxRetries: 1,
  });
  const parsed = JSON.parse(res.text) as {
    projects?: Array<{
      id: string;
      name: string;
      framework?: string | null;
      targets?: { production?: { url?: string } };
    }>;
  };
  return (parsed.projects ?? []).map((p) => ({
    externalProjectId: p.id,
    name: p.name,
    framework: p.framework ?? null,
    productionUrl: p.targets?.production?.url ?? null,
    vercelTeamId: teamId ?? null,
  }));
}

export async function listVercelProjectDomains(
  creds: VercelAuth,
  projectId: string,
  teamId?: string | null,
): Promise<VercelDomainAttachment[]> {
  const res = await providerFetch({
    provider: "vercel",
    url: withTeam(`/v9/projects/${encodeURIComponent(projectId)}/domains`, teamId),
    method: "GET",
    headers: buildHeaders(creds),
    timeoutMs: 6000,
    maxRetries: 1,
  });
  const parsed = JSON.parse(res.text) as {
    domains?: VercelDomainAttachment[];
  };
  return parsed.domains ?? [];
}

export async function addDomainToVercelProject(
  creds: VercelAuth,
  input: {
    projectId: string;
    domain: string;
    teamId?: string | null;
    redirect?: string | null;
    redirectStatusCode?: 301 | 302 | 307 | 308 | null;
  },
): Promise<VercelDomainAttachment> {
  const fqdn = normalizeDomainFqdn(input.domain);
  const res = await providerFetch({
    provider: "vercel",
    url: withTeam(
      `/v10/projects/${encodeURIComponent(input.projectId)}/domains`,
      input.teamId,
    ),
    method: "POST",
    headers: buildHeaders(creds),
    body: JSON.stringify({
      name: fqdn,
      ...(input.redirect ? { redirect: normalizeDomainFqdn(input.redirect) } : {}),
      ...(input.redirectStatusCode
        ? { redirectStatusCode: input.redirectStatusCode }
        : {}),
    }),
  });
  return JSON.parse(res.text) as VercelDomainAttachment;
}

export async function getVercelProjectDomain(
  creds: VercelAuth,
  projectId: string,
  domain: string,
  teamId?: string | null,
): Promise<VercelDomainAttachment> {
  const fqdn = normalizeDomainFqdn(domain);
  const res = await providerFetch({
    provider: "vercel",
    url: withTeam(
      `/v9/projects/${encodeURIComponent(projectId)}/domains/${encodeURIComponent(fqdn)}`,
      teamId,
    ),
    method: "GET",
    headers: buildHeaders(creds),
  });
  return JSON.parse(res.text) as VercelDomainAttachment;
}

export async function verifyVercelProjectDomain(
  creds: VercelAuth,
  projectId: string,
  domain: string,
  teamId?: string | null,
): Promise<VercelDomainAttachment> {
  const fqdn = normalizeDomainFqdn(domain);
  const res = await providerFetch({
    provider: "vercel",
    url: withTeam(
      `/v9/projects/${encodeURIComponent(projectId)}/domains/${encodeURIComponent(fqdn)}/verify`,
      teamId,
    ),
    method: "POST",
    headers: buildHeaders(creds),
  });
  return JSON.parse(res.text) as VercelDomainAttachment;
}

export async function getVercelDomainConfig(
  creds: VercelAuth,
  domain: string,
  teamId?: string | null,
): Promise<VercelDomainConfig> {
  const fqdn = normalizeDomainFqdn(domain);
  const res = await providerFetch({
    provider: "vercel",
    url: withTeam(`/v6/domains/${encodeURIComponent(fqdn)}/config`, teamId),
    method: "GET",
    headers: buildHeaders(creds),
    timeoutMs: 6000,
    maxRetries: 1,
  });
  return JSON.parse(res.text) as VercelDomainConfig;
}

export async function removeDomainFromVercelProject(
  creds: VercelAuth,
  projectId: string,
  domain: string,
  teamId?: string | null,
): Promise<void> {
  const fqdn = normalizeDomainFqdn(domain);
  await providerFetch({
    provider: "vercel",
    url: withTeam(
      `/v9/projects/${encodeURIComponent(projectId)}/domains/${encodeURIComponent(fqdn)}`,
      teamId,
    ),
    method: "DELETE",
    headers: buildHeaders(creds),
  });
}
