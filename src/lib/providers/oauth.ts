import crypto from "node:crypto";
import type { ProviderType } from "@/db/schema";

export const OAUTH_STATE_COOKIE_NAME = "domyn_provider_oauth";

export type OAuthCapableProvider = "vercel" | "cloudflare";

interface OAuthClientConfig {
  provider: OAuthCapableProvider;
  clientId: string;
  clientSecret: string;
  authorizeUrl: string;
  tokenUrl: string;
  scopes: string[];
}

interface StoredOAuthState {
  state: string;
  verifier: string;
  workspaceId: string;
  provider: OAuthCapableProvider;
  returnTo: string;
  exp: number;
}

function getSigningSecret(): Buffer {
  const raw =
    process.env.BETTER_AUTH_SECRET ||
    process.env.DOMYN_MASTER_KEY ||
    "dev-only-domyn-oauth-signing-key";
  return crypto.createHash("sha256").update(`oauth:${raw}`).digest();
}

export function isOAuthCapableProvider(
  value: string,
): value is OAuthCapableProvider {
  return value === "vercel" || value === "cloudflare";
}

export function getOAuthConfig(
  provider: OAuthCapableProvider,
): OAuthClientConfig | null {
  if (provider === "vercel") {
    const clientId = process.env.VERCEL_OAUTH_CLIENT_ID?.trim();
    const clientSecret = process.env.VERCEL_OAUTH_CLIENT_SECRET?.trim();
    if (!clientId || !clientSecret) return null;
    return {
      provider: "vercel",
      clientId,
      clientSecret,
      authorizeUrl: "https://vercel.com/oauth/authorize",
      tokenUrl: "https://api.vercel.com/login/oauth/token",
      scopes: ["openid", "profile", "email", "offline_access"],
    };
  }

  const clientId = process.env.CLOUDFLARE_OAUTH_CLIENT_ID?.trim();
  const clientSecret = process.env.CLOUDFLARE_OAUTH_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;
  return {
    provider: "cloudflare",
    clientId,
    clientSecret,
    authorizeUrl: "https://dash.cloudflare.com/oauth2/auth",
    tokenUrl: "https://dash.cloudflare.com/oauth2/token",
    scopes: ["account:read", "zone:read", "zone:edit", "dns_records:edit", "offline_access"],
  };
}

export function isProviderOAuthConfigured(provider: ProviderType): boolean {
  if (!isOAuthCapableProvider(provider)) return false;
  return getOAuthConfig(provider) !== null;
}

export function sanitizeOAuthReturnPath(raw: string | null): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) {
    return "/";
  }
  return raw;
}

export function generatePkcePair(): { verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto
    .createHash("sha256")
    .update(verifier)
    .digest("base64url");
  return { verifier, challenge };
}

export function sealOAuthStateCookie(payload: StoredOAuthState): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(body)
    .digest("base64url");
  return `${body}.${sig}`;
}

export function verifyOAuthStateCookie(
  token: string | undefined | null,
): StoredOAuthState | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;

  const expectedSig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(body)
    .digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (
    sigBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(sigBuf, expectedBuf)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(body, "base64url").toString("utf8"),
    ) as StoredOAuthState;
    if (!parsed.state || !parsed.verifier || !parsed.workspaceId) return null;
    if (typeof parsed.exp !== "number" || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function buildProviderAuthorizeUrl(options: {
  config: OAuthClientConfig;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}): string {
  const url = new URL(options.config.authorizeUrl);
  url.searchParams.set("client_id", options.config.clientId);
  url.searchParams.set("redirect_uri", options.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", options.config.scopes.join(" "));
  url.searchParams.set("state", options.state);
  url.searchParams.set("code_challenge", options.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

export async function exchangeProviderOAuthCode(options: {
  config: OAuthClientConfig;
  code: string;
  redirectUri: string;
  codeVerifier: string;
}): Promise<{ accessToken: string }> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: options.config.clientId,
    client_secret: options.config.clientSecret,
    code: options.code,
    redirect_uri: options.redirectUri,
    code_verifier: options.codeVerifier,
  });

  const res = await fetch(options.config.tokenUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: body.toString(),
    signal: AbortSignal.timeout(12000),
  });

  const data = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    error?: string;
    error_description?: string;
  };
  if (!res.ok || !data.access_token) {
    throw new Error(
      data.error_description ||
        data.error ||
        `${options.config.provider} OAuth token exchange failed (${res.status}).`,
    );
  }

  return { accessToken: data.access_token };
}
