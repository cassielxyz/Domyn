import Link from "next/link";
import {
  ActivityIcon,
  ArrowUpRightIcon,
  ClockAlertIcon,
  GlobeIcon,
  LayersIcon,
  PlugIcon,
  ShieldCheckIcon,
  TriangleIcon,
} from "lucide-react";
import { getAuthenticatedContext } from "@/lib/auth/session";
import { hasWorkspacePermission } from "@/lib/auth/rbac";
import { getWorkspaceOverview } from "@/lib/dashboard/overview";
import { listWorkspaceConnections } from "@/lib/providers/connections";
import { ProviderOnboardingWizard } from "@/components/onboarding/provider-onboarding-wizard";
import { StatusBadge, statusToneFromValue } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";

function formatShortDate(iso: string): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(iso));
}

function formatDateTime(iso: string): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

export default async function OverviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await getAuthenticatedContext();
  if (!ctx) return null;

  const sp = await searchParams;
  const overview = await getWorkspaceOverview(ctx.workspace.id);
  const { stats } = overview;

  const showOnboarding =
    sp.setup === "1" ||
    (stats.connectedProviders === 0 && sp.skipOnboarding !== "1");

  if (showOnboarding) {
    const connections = await listWorkspaceConnections(ctx.workspace.id);
    const canManage = hasWorkspacePermission(ctx.role, "provider:manage");
    return (
      <ProviderOnboardingWizard
        initialConnections={connections}
        egressIpv4Hint={process.env.DOMYN_EGRESS_IPV4 ?? null}
        canManage={canManage}
      />
    );
  }

  const metricCards = [
    { label: "Total Domains", value: stats.totalDomains, icon: GlobeIcon, href: "/domains" },
    {
      label: "Connected Providers",
      value: stats.connectedProviders,
      icon: PlugIcon,
      href: "/providers",
    },
    {
      label: "Cloudflare Protected",
      value: stats.cloudflareProtectedDomains,
      icon: ShieldCheckIcon,
      href: "/domains?status=protected",
    },
    {
      label: "Vercel Connected",
      value: stats.vercelConnectedDomains,
      icon: TriangleIcon,
      href: "/domains?status=connected",
    },
    {
      label: "Pending Configurations",
      value: stats.pendingConfigurations,
      icon: ActivityIcon,
      href: "/automation",
    },
    {
      label: "Expiring Soon (30d)",
      value: stats.expiringDomainsCount,
      icon: ClockAlertIcon,
      href: "/domains",
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      {/* Header & Quick Actions */}
      <section className="flex flex-col justify-between gap-4 border-b border-border pb-5 md:flex-row md:items-end">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            Infrastructure Overview
          </h1>
          <p className="text-sm text-muted-foreground">
            Unified DNS, registrar, Cloudflare protection, and Vercel deployment status for{" "}
            <span className="font-medium text-foreground">{ctx.workspace.name}</span>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline" size="sm" className="domyn-pressable min-h-9">
            <Link href="/providers">
              <PlugIcon data-icon="inline-start" aria-hidden="true" />
              Connect Provider
            </Link>
          </Button>
          <Button asChild variant="outline" size="sm" className="domyn-pressable min-h-9">
            <Link href="/domains">
              <GlobeIcon data-icon="inline-start" aria-hidden="true" />
              Add Domain
            </Link>
          </Button>
          <Button asChild variant="outline" size="sm" className="domyn-pressable min-h-9">
            <Link href="/domains?action=protect">
              <ShieldCheckIcon data-icon="inline-start" aria-hidden="true" />
              Protect Domain
            </Link>
          </Button>
          <Button asChild size="sm" className="domyn-pressable min-h-9">
            <Link href="/subdomains">
              <LayersIcon data-icon="inline-start" aria-hidden="true" />
              Create Subdomain
            </Link>
          </Button>
        </div>
      </section>

      {/* Monochrome Metric Strip */}
      <section aria-label="Workspace metrics" className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
        {metricCards.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.label}
              href={item.href}
              className="group flex flex-col justify-between gap-3 rounded-lg border border-border bg-card p-4 transition-colors hover:border-foreground/25"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  {item.label}
                </span>
                <Icon
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground"
                />
              </div>
              <span className="tabular-nums text-2xl font-semibold tracking-tight text-foreground">
                {item.value}
              </span>
            </Link>
          );
        })}
      </section>

      {/* Onboarding Empty State when workspace has no connections */}
      {stats.connectedProviders === 0 && stats.totalDomains === 0 ? (
        <Card className="border-border bg-card shadow-none">
          <CardContent className="py-10">
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <PlugIcon aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle>Connect your first provider</EmptyTitle>
                <EmptyDescription>
                  Link GoDaddy, Namecheap, Name.com, Cloudflare, or Vercel once to discover
                  your domains and automate DNS, SSL, and deployments.
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent className="flex flex-wrap justify-center gap-2">
                <Button asChild className="domyn-pressable">
                  <Link href="/providers">Connect Providers</Link>
                </Button>
                <Button asChild variant="outline" className="domyn-pressable">
                  <Link href="/settings">Review Workspace Security</Link>
                </Button>
              </EmptyContent>
            </Empty>
          </CardContent>
        </Card>
      ) : null}

      {/* Expiring Domains + Recent Activity */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <Card className="border-border bg-card shadow-none lg:col-span-5">
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
            <div className="flex flex-col gap-0.5">
              <CardTitle className="text-sm font-semibold">Expiring Domains</CardTitle>
              <CardDescription className="text-xs">
                Registrations renewing or expiring within 30 days
              </CardDescription>
            </div>
            <Link
              href="/domains"
              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              View all
              <ArrowUpRightIcon aria-hidden="true" className="size-3.5" />
            </Link>
          </CardHeader>
          <CardContent>
            {overview.expiringDomains.length === 0 ? (
              <div className="rounded-md border border-dashed border-border px-4 py-8 text-center">
                <p className="text-sm font-medium text-foreground">
                  No domains expiring soon
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Domains expiring within the next 30 days will surface here.
                </p>
              </div>
            ) : (
              <ul className="flex flex-col divide-y divide-border">
                {overview.expiringDomains.map((domain) => (
                  <li
                    key={domain.id}
                    className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <Link
                        href={`/domains?selected=${domain.id}`}
                        className="truncate font-mono text-sm font-medium text-foreground hover:text-primary"
                      >
                        {domain.fqdn}
                      </Link>
                      <span className="text-xs text-muted-foreground capitalize">
                        {domain.registrarProvider.replace("_", " ")} ·{" "}
                        {domain.autoRenew ? "Auto-renew on" : "Auto-renew off"}
                      </span>
                    </div>
                    <span className="tabular-nums shrink-0 text-xs font-medium text-muted-foreground">
                      {formatShortDate(domain.expiresAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card className="border-border bg-card shadow-none lg:col-span-7">
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
            <div className="flex flex-col gap-0.5">
              <CardTitle className="text-sm font-semibold">Recent Activities</CardTitle>
              <CardDescription className="text-xs">
                Server-recorded authentication, provider, DNS, and deployment events
              </CardDescription>
            </div>
            <Link
              href="/audit"
              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              Audit log
              <ArrowUpRightIcon aria-hidden="true" className="size-3.5" />
            </Link>
          </CardHeader>
          <CardContent>
            {overview.recentActivities.length === 0 ? (
              <div className="rounded-md border border-dashed border-border px-4 py-8 text-center">
                <p className="text-sm font-medium text-foreground">
                  No recent activity yet
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Connecting providers, syncing domains, and DNS updates appear here.
                </p>
              </div>
            ) : (
              <ul className="flex flex-col divide-y divide-border">
                {overview.recentActivities.map((event) => (
                  <li
                    key={event.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="truncate font-mono text-xs font-medium text-foreground">
                        {event.action}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {event.resourceType}
                        {event.resourceId ? ` · ${event.resourceId}` : ""}
                      </span>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <StatusBadge
                        tone={statusToneFromValue(event.outcome)}
                        label={event.outcome}
                      />
                      <span className="tabular-nums text-xs text-muted-foreground">
                        {formatDateTime(event.createdAt)}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
