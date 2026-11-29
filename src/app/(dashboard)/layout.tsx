import { cookies } from "next/headers";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { auditEvents } from "@/db/schema";
import { ONBOARDED_COOKIE_NAME } from "@/app/api/onboarding/complete/route";
import { AppShell } from "@/components/layout/app-shell";
import { ProviderOnboardingWizard } from "@/components/onboarding/provider-onboarding-wizard";
import { hasWorkspacePermission } from "@/lib/auth/rbac";
import { getAuthenticatedContext } from "@/lib/auth/session";
import { listWorkspaceConnections } from "@/lib/providers/connections";
import { PROVIDER_ORDER } from "@/lib/providers/metadata";
import { isProviderOAuthConfigured } from "@/lib/providers/oauth";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const context = await getAuthenticatedContext();
  if (!context) {
    return (
      <div className="flex min-h-dvh items-center justify-center p-6 text-sm text-muted-foreground">
        Initializing workspace session… Refresh the page to continue.
      </div>
    );
  }

  const [connections, cookieStore] = await Promise.all([
    listWorkspaceConnections(context.workspace.id),
    cookies(),
  ]);

  const connectedTypes = new Set(
    connections.filter((c) => c.status !== "disconnected").map((c) => c.provider),
  );
  const allFiveConnected = PROVIDER_ORDER.every((p) => connectedTypes.has(p));
  const hasOnboardedCookie =
    cookieStore.get(ONBOARDED_COOKIE_NAME)?.value === context.workspace.id;

  let onboardingCompleted = allFiveConnected || hasOnboardedCookie;
  if (!onboardingCompleted) {
    const db = await getDb();
    const [doneEvent] = await db
      .select({ id: auditEvents.id })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.workspaceId, context.workspace.id),
          eq(auditEvents.action, "onboarding.completed"),
        ),
      )
      .limit(1);
    onboardingCompleted = Boolean(doneEvent);
  }

  if (!onboardingCompleted) {
    const canManage = hasWorkspacePermission(context.role, "provider:manage");
    return (
      <main id="main-content" className="min-h-dvh bg-background text-foreground">
        <ProviderOnboardingWizard
          initialConnections={connections}
          egressIpv4Hint={process.env.DOMYN_EGRESS_IPV4 ?? null}
          canManage={canManage}
          oauthConfiguredProviders={{
            vercel: isProviderOAuthConfigured("vercel"),
            cloudflare: isProviderOAuthConfigured("cloudflare"),
          }}
          fullScreen
        />
      </main>
    );
  }

  const providerMode =
    process.env.DOMYN_PROVIDER_MODE === "live" ? "live" : "mock";

  return (
    <AppShell context={context} providerMode={providerMode}>
      {children}
    </AppShell>
  );
}
