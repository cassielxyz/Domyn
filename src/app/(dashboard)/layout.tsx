import { getAuthenticatedContext } from "@/lib/auth/session";
import { AppShell } from "@/components/layout/app-shell";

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

  const providerMode =
    process.env.DOMYN_PROVIDER_MODE === "live" ? "live" : "mock";

  return (
    <AppShell context={context} providerMode={providerMode}>
      {children}
    </AppShell>
  );
}
