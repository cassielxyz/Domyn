import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { organization, twoFactor } from "better-auth/plugins";
import { getDb } from "@/db";
import * as schema from "@/db/schema";

export type DomynAuth = ReturnType<typeof createAuthInstance>;

type GlobalAuthCache = {
  __domynAuth?: DomynAuth;
  __domynAuthPromise?: Promise<DomynAuth>;
};

const globalAuthCache = globalThis as unknown as GlobalAuthCache;

function resolveBaseUrl(): string {
  if (process.env.BETTER_AUTH_URL) return process.env.BETTER_AUTH_URL;
  if (process.env.NEXT_PUBLIC_APP_URL) return process.env.NEXT_PUBLIC_APP_URL;
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  }
  if (process.env.VERCEL_URL) {
    return `https://${process.env.VERCEL_URL}`;
  }
  return "http://localhost:3000";
}

function resolveTrustedOrigins(baseUrl: string): string[] {
  const defaults = [
    baseUrl,
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://127.0.0.1:3100",
  ];
  for (const vercelHost of [
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
    process.env.VERCEL_BRANCH_URL,
    process.env.VERCEL_URL,
  ]) {
    if (vercelHost) {
      defaults.push(`https://${vercelHost}`);
    }
  }
  const extra = (process.env.BETTER_AUTH_TRUSTED_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return Array.from(new Set([...defaults, ...extra]));
}

function createAuthInstance(db: Awaited<ReturnType<typeof getDb>>) {
  const baseURL = resolveBaseUrl();
  const isHttps = baseURL.startsWith("https://");

  return betterAuth({
    appName: "Domyn",
    baseURL,
    secret:
      process.env.BETTER_AUTH_SECRET ??
      (process.env.NODE_ENV === "test"
        ? "domyn-vitest-ephemeral-secret-32-chars-minimum"
        : undefined),
    trustedOrigins: resolveTrustedOrigins(baseURL),
    database: drizzleAdapter(db, {
      provider: "pg",
      schema,
    }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      autoSignIn: true,
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
    },
    rateLimit: {
      enabled:
        process.env.NODE_ENV === "production" ||
        process.env.DOMYN_FORCE_RATE_LIMIT === "true",
      storage: "database",
      window: 60,
      max: Number(process.env.DOMYN_AUTH_GLOBAL_LIMIT ?? 100),
      customRules: {
        "/sign-in/email": {
          window: 60,
          max: Number(process.env.DOMYN_AUTH_SIGNIN_LIMIT ?? 10),
        },
        "/sign-up/email": {
          window: 60,
          max: Number(process.env.DOMYN_AUTH_SIGNUP_LIMIT ?? 5),
        },
      },
    },
    advanced: {
      disableCSRFCheck: false,
      useSecureCookies: isHttps,
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: "lax",
        secure: isHttps,
      },
    },
    plugins: [
      organization({
        allowUserToCreateOrganization: true,
        creatorRole: "owner",
        organizationLimit: 10,
        membershipLimit: 100,
      }),
      twoFactor({
        issuer: "Domyn",
      }),
      nextCookies(),
    ],
  });
}

export async function getAuth(): Promise<DomynAuth> {
  if (globalAuthCache.__domynAuth) {
    return globalAuthCache.__domynAuth;
  }
  if (!globalAuthCache.__domynAuthPromise) {
    globalAuthCache.__domynAuthPromise = (async () => {
      const db = await getDb();
      const instance = createAuthInstance(db);
      globalAuthCache.__domynAuth = instance;
      return instance;
    })();
  }
  return globalAuthCache.__domynAuthPromise;
}

export function resetAuthForTests(): void {
  globalAuthCache.__domynAuth = undefined;
  globalAuthCache.__domynAuthPromise = undefined;
}
