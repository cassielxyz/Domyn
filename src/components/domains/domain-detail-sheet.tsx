"use client";

import * as React from "react";
import Link from "next/link";
import {
  CheckCircle2Icon,
  ClockIcon,
  GlobeIcon,
  LayersIcon,
  LockIcon,
  MailCheckIcon,
  RefreshCwIcon,
  ServerIcon,
  ShieldCheckIcon,
  Trash2Icon,
  TriangleIcon,
} from "lucide-react";
import { toast } from "sonner";
import { PROVIDER_CATALOG } from "@/lib/providers/metadata";
import type { DomainDetailDto } from "@/lib/sync/discovery";
import { StatusBadge, statusToneFromValue } from "@/components/shared/status-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CloudflareProtectPanel } from "@/components/automation/cloudflare-protect-panel";
import { VercelAttachPanel } from "@/components/automation/vercel-attach-panel";

function formatRegistrarName(provider: string): string {
  if (provider === "external_unconnected") return "Manual / External";
  if (provider in PROVIDER_CATALOG) {
    return PROVIDER_CATALOG[provider as keyof typeof PROVIDER_CATALOG].displayName;
  }
  return provider;
}

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(iso));
}

function humanizeStatus(status: string): string {
  return status.replace(/_/g, " ");
}

function getNextRecommendedStep(detail: DomainDetailDto): {
  title: string;
  description: string;
  actionLabel: string;
  phaseTarget: "cloudflare" | "vercel" | "complete";
} {
  if (detail.cloudflareStatus !== "active") {
    return {
      title: "Protect domain with Cloudflare",
      description:
        detail.cloudflareStatus === "pending_ns"
          ? "Cloudflare zone exists and awaits authoritative nameserver verification."
          : "Create a Cloudflare zone, inspect existing MX/TXT records, and switch nameservers safely.",
      actionLabel: "Protect with Cloudflare",
      phaseTarget: "cloudflare",
    };
  }
  if (detail.vercelMappings.length === 0) {
    return {
      title: "Connect to Vercel project",
      description:
        "Cloudflare zone is active. Attach this domain to a Vercel team project and reconcile DNS.",
      actionLabel: "Connect Vercel Project",
      phaseTarget: "vercel",
    };
  }
  return {
    title: "All core protections active",
    description:
      "Cloudflare DNS, SSL/TLS, and Vercel routing are configured and synced.",
    actionLabel: "Configuration Complete",
    phaseTarget: "complete",
  };
}

export function DomainDetailSheet({
  domainId,
  open,
  onOpenChange,
  canRunAutomation = false,
  canApproveNameservers = false,
  onDomainUpdated,
}: {
  domainId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canRunAutomation?: boolean;
  canApproveNameservers?: boolean;
  onDomainUpdated?: () => void;
}) {
  const [detail, setDetail] = React.useState<DomainDetailDto | null>(null);
  const [loading, setLoading] = React.useState(Boolean(open && domainId));
  const [error, setError] = React.useState<string | null>(null);
  const [isDeleting, setIsDeleting] = React.useState(false);

  async function handleRemoveFromWorkspace() {
    if (!domainId || !detail) return;
    setIsDeleting(true);
    try {
      const res = await fetch(`/api/domains/${encodeURIComponent(domainId)}`, {
        method: "DELETE",
      });
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(payload.error ?? "Unable to remove domain.");
        return;
      }
      toast.success(`Removed ${detail.fqdn} from workspace list.`);
      onOpenChange(false);
      onDomainUpdated?.();
    } finally {
      setIsDeleting(false);
    }
  }

  const loadDomain = React.useCallback(async (id: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/domains/${encodeURIComponent(id)}`);
      const payload = (await res.json().catch(() => ({}))) as {
        domain?: DomainDetailDto;
        error?: string;
      };
      if (!res.ok || !payload.domain) {
        setError(payload.error ?? "Unable to load domain details.");
        setDetail(null);
        return;
      }
      setDetail(payload.domain);
    } catch {
      setError("Network error while loading domain details.");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (!open || !domainId) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/domains/${encodeURIComponent(domainId)}`);
        const payload = (await res.json().catch(() => ({}))) as {
          domain?: DomainDetailDto;
          error?: string;
        };
        if (cancelled) return;
        if (!res.ok || !payload.domain) {
          setError(payload.error ?? "Unable to load domain details.");
          setDetail(null);
        } else {
          setError(null);
          setDetail(payload.domain);
        }
      } catch {
        if (!cancelled) setError("Network error while loading domain details.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, domainId]);

  const criticalRecordsCount = detail
    ? detail.dnsRecords.filter((r) => r.isCriticalEmailOrVerify).length
    : 0;
  const recommended = detail ? getNextRecommendedStep(detail) : null;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full overflow-y-auto sm:max-w-2xl"
      >
        <SheetHeader className="border-b border-border pb-4 pr-8">
          <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <GlobeIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <SheetTitle className="font-mono text-base font-semibold tracking-tight truncate">
                {detail?.fqdn ?? "Domain Inspection"}
              </SheetTitle>
            </div>
            {detail ? (
              <div className="flex items-center gap-2">
                <StatusBadge
                  tone={statusToneFromValue(detail.overallStatus)}
                  label={humanizeStatus(detail.overallStatus)}
                />
                <Button
                  type="button"
                  size="icon-sm"
                  variant="outline"
                  aria-label="Refresh domain detail"
                  onClick={() => {
                    if (domainId) void loadDomain(domainId);
                  }}
                >
                  <RefreshCwIcon className="size-3.5" aria-hidden="true" />
                </Button>
                {canRunAutomation ? (
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="outline"
                    aria-label="Remove domain from list"
                    title="Remove domain from workspace list"
                    disabled={isDeleting}
                    onClick={() => void handleRemoveFromWorkspace()}
                  >
                    <Trash2Icon className="size-3.5" aria-hidden="true" />
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
          <SheetDescription>
            {detail
              ? `${formatRegistrarName(detail.registrarProvider)} · Expires ${formatDate(detail.expiresAt)} · Last synced ${formatDate(detail.lastSyncedAt)}`
              : "Unified DNS, nameserver, Cloudflare, and Vercel configuration state."}
          </SheetDescription>
        </SheetHeader>

        <div className="flex flex-col gap-5 p-4 pt-2 sm:p-6 sm:pt-3">
          {loading && !detail ? (
            <div className="flex flex-col gap-3">
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-32 w-full" />
              <Skeleton className="h-44 w-full" />
            </div>
          ) : error ? (
            <Alert variant="destructive">
              <AlertTitle>Could not load domain</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : detail ? (
            <>
              {/* Continue Process / Next Step Summary */}
              {recommended ? (
                <Card className="border-border bg-muted/30 shadow-none">
                  <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex flex-col gap-1 min-w-0">
                      <span className="text-sm font-medium text-foreground">
                        {recommended.title}
                      </span>
                      <p className="text-xs text-muted-foreground leading-relaxed">
                        {recommended.description}
                      </p>
                    </div>
                    {recommended.phaseTarget === "complete" ? (
                      <Badge
                        variant="outline"
                        className="shrink-0 max-w-full whitespace-normal text-left border-[var(--status-success-border)] bg-[var(--status-success-bg)] text-[var(--status-success-fg)]"
                      >
                        <CheckCircle2Icon className="size-3.5 shrink-0" aria-hidden="true" />
                        <span>Verified Ready</span>
                      </Badge>
                    ) : null}
                  </CardContent>
                </Card>
              ) : null}

              {/* Autonomous Cloudflare Protection Workflow */}
              <CloudflareProtectPanel
                domainId={detail.id}
                domainFqdn={detail.fqdn}
                cloudflareStatus={detail.cloudflareStatus}
                initialActiveJobId={
                  detail.recentJobs.find(
                    (j) =>
                      j.jobType === "cloudflare_protect" &&
                      [
                        "pending",
                        "validating",
                        "awaiting_approval",
                        "configuring",
                        "propagating",
                        "verifying",
                        "requires_manual_action",
                      ].includes(j.state),
                  )?.id ??
                  detail.recentJobs.find((j) => j.jobType === "cloudflare_protect")
                    ?.id ??
                  null
                }
                canRunAutomation={canRunAutomation}
                canApproveNameservers={canApproveNameservers}
                onUpdated={() => {
                  if (domainId) void loadDomain(domainId);
                  onDomainUpdated?.();
                }}
              />

              {/* Vercel Deployment & Dynamic DNS Workflow */}
              <VercelAttachPanel
                domainId={detail.id}
                domainFqdn={detail.fqdn}
                cloudflareStatus={detail.cloudflareStatus}
                existingMappingCount={detail.vercelMappings.length}
                initialJobId={
                  detail.recentJobs.find((j) => j.jobType === "vercel_attach")
                    ?.id ?? null
                }
                canRunAutomation={canRunAutomation}
                onUpdated={() => {
                  if (domainId) void loadDomain(domainId);
                  onDomainUpdated?.();
                }}
              />

              {/* Status Checklist Grid */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Card className="border-border bg-card shadow-none min-w-0">
                  <CardHeader className="pb-2">
                    <CardTitle className="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
                      <span className="flex items-center gap-1.5">
                        <ShieldCheckIcon className="size-3.5" aria-hidden="true" />
                        Cloudflare Zone
                      </span>
                      <StatusBadge
                        tone={statusToneFromValue(detail.cloudflareStatus)}
                        label={humanizeStatus(detail.cloudflareStatus)}
                      />
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="text-xs text-foreground">
                    {detail.cloudflareZone ? (
                      <div className="flex flex-col gap-1">
                        <span className="font-mono text-muted-foreground">
                          Zone {detail.cloudflareZone.cfZoneId}
                        </span>
                        <span>
                          SSL Mode:{" "}
                          <strong className="font-medium capitalize">
                            {detail.cloudflareZone.sslMode}
                          </strong>{" "}
                          · Edge cert:{" "}
                          <span className="capitalize">
                            {detail.cloudflareZone.edgeCertStatus}
                          </span>
                        </span>
                      </div>
                    ) : (
                      <span className="text-muted-foreground">
                        Not onboarded to Cloudflare yet.
                      </span>
                    )}
                  </CardContent>
                </Card>

                <Card className="border-border bg-card shadow-none min-w-0">
                  <CardHeader className="pb-2">
                    <CardTitle className="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
                      <span className="flex items-center gap-1.5">
                        <TriangleIcon className="size-3.5" aria-hidden="true" />
                        Vercel Routing
                      </span>
                      <StatusBadge
                        tone={
                          detail.vercelMappings.some((m) => m.misconfigured)
                            ? "danger"
                            : detail.vercelMappings.length > 0
                              ? "success"
                              : "neutral"
                        }
                        label={
                          detail.vercelMappings.length > 0
                            ? `${detail.vercelMappings.length} mapped`
                            : "Unmapped"
                        }
                      />
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="text-xs text-foreground">
                    {detail.vercelMappings.length > 0 ? (
                      <div className="flex flex-col gap-1">
                        <span className="font-medium truncate">
                          {detail.vercelProjects.join(", ")}
                        </span>
                        <span className="text-muted-foreground">
                          {detail.vercelMappings.every((m) => m.dnsConfigured)
                            ? "DNS configuration verified on Vercel."
                            : "Awaiting DNS verification."}
                        </span>
                      </div>
                    ) : (
                      <span className="text-muted-foreground">
                        No Vercel project bindings discovered.
                      </span>
                    )}
                  </CardContent>
                </Card>

                <Card className="border-border bg-card shadow-none min-w-0">
                  <CardHeader className="pb-2">
                    <CardTitle className="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
                      <span className="flex items-center gap-1.5">
                        <ServerIcon className="size-3.5" aria-hidden="true" />
                        DNS & Email Safety
                      </span>
                      <StatusBadge
                        tone={statusToneFromValue(detail.dnsStatus)}
                        label={humanizeStatus(detail.dnsStatus)}
                      />
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="text-xs text-foreground">
                    <div className="flex flex-col gap-1 tabular-nums">
                      <span>{detail.dnsRecords.length} synced DNS records</span>
                      <span className="flex items-center gap-1 text-muted-foreground">
                        <MailCheckIcon className="size-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          {criticalRecordsCount} preserved email/verification record
                          {criticalRecordsCount === 1 ? "" : "s"}
                        </span>
                      </span>
                    </div>
                  </CardContent>
                </Card>

                <Card className="border-border bg-card shadow-none min-w-0">
                  <CardHeader className="pb-2">
                    <CardTitle className="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
                      <span className="flex items-center gap-1.5">
                        <LockIcon className="size-3.5" aria-hidden="true" />
                        DNSSEC & Renewal
                      </span>
                      <StatusBadge
                        tone={
                          detail.dnssecStatus === "signed_external"
                            ? "warning"
                            : detail.dnssecStatus === "signed_cloudflare"
                              ? "success"
                              : "neutral"
                        }
                        label={`DNSSEC ${humanizeStatus(detail.dnssecStatus)}`}
                      />
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="text-xs text-foreground tabular-nums">
                    <div className="flex flex-col gap-1">
                      <span>
                        Auto-renew:{" "}
                        {detail.autoRenew === null
                          ? "Unknown"
                          : detail.autoRenew
                            ? "Enabled"
                            : "Disabled"}
                      </span>
                      <span className="text-muted-foreground">
                        Transfer lock:{" "}
                        {detail.transferLocked === null
                          ? "Unknown"
                          : detail.transferLocked
                            ? "Locked"
                            : "Unlocked"}
                      </span>
                    </div>
                  </CardContent>
                </Card>
              </div>

              {/* Detail Tabs */}
              <Tabs defaultValue="overview" className="w-full">
                <TabsList className="w-full justify-start overflow-x-auto">
                  <TabsTrigger value="overview">Overview</TabsTrigger>
                  <TabsTrigger value="dns">
                    DNS Records ({detail.dnsRecords.length})
                  </TabsTrigger>
                  <TabsTrigger value="activity">
                    Activity ({detail.recentJobs.length})
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="overview" className="mt-3 flex flex-col gap-4">
                  {/* Nameserver Comparison */}
                  <div className="flex flex-col gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Nameservers
                    </h3>
                    {detail.nameserverSources.length === 0 ? (
                      <p className="text-sm text-muted-foreground">
                        No nameserver records synced yet.
                      </p>
                    ) : (
                      <div className="flex flex-col gap-2">
                        {detail.nameserverSources.map((src) => (
                          <div
                            key={src.source}
                            className="rounded-md border border-border bg-card p-3 text-xs"
                          >
                            <div className="mb-1.5 flex items-center justify-between gap-2">
                              <span className="font-medium capitalize text-foreground">
                                {src.source.replace(/_/g, " ")}
                              </span>
                              <span className="text-muted-foreground tabular-nums">
                                {src.nameservers.length} NS
                              </span>
                            </div>
                            <div className="flex flex-col gap-1 font-mono text-muted-foreground">
                              {src.nameservers.map((ns) => (
                                <span key={ns} className="break-all">
                                  {ns}
                                </span>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Vercel Mappings */}
                  <div className="flex flex-col gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Vercel Domain Bindings
                    </h3>
                    {detail.vercelMappings.length === 0 ? (
                      <p className="text-sm text-muted-foreground">
                        No Vercel projects currently attached to {detail.fqdn}.
                      </p>
                    ) : (
                      <div className="flex flex-col gap-2">
                        {detail.vercelMappings.map((map) => (
                          <div
                            key={map.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card p-3 text-xs min-w-0"
                          >
                            <div className="flex flex-col gap-0.5 min-w-0">
                              <span className="font-mono font-medium text-foreground break-all">
                                {map.attachedHostname}
                              </span>
                              <span className="text-muted-foreground">
                                Project: {map.projectName}
                                {map.teamName ? ` (${map.teamName})` : ""}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <StatusBadge
                                tone={map.vercelVerified ? "success" : "warning"}
                                label={map.vercelVerified ? "Verified" : "Pending Verify"}
                              />
                              <StatusBadge
                                tone={map.misconfigured ? "danger" : "success"}
                                label={map.misconfigured ? "Misconfigured" : "DNS OK"}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Subdomains Summary */}
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        <LayersIcon className="size-3.5" aria-hidden="true" />
                        Tracked Subdomains ({detail.subdomains.length})
                      </h3>
                      <Button asChild variant="outline" size="xs">
                        <Link href={`/subdomains?domainId=${encodeURIComponent(detail.id)}`}>
                          Manage Subdomains
                        </Link>
                      </Button>
                    </div>
                    {detail.subdomains.length === 0 ? (
                      <p className="text-sm text-muted-foreground">
                        No subdomain records discovered yet.
                      </p>
                    ) : (
                      <div className="flex flex-col gap-2">
                        {detail.subdomains.map((sub) => (
                          <div
                            key={sub.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card p-3 text-xs"
                          >
                            <div className="flex flex-col gap-0.5 min-w-0">
                              <span className="font-mono font-medium text-foreground break-all">
                                {sub.fqdn}
                              </span>
                              <span className="font-mono text-muted-foreground break-all">
                                {sub.targetType} → {sub.targetValue}
                              </span>
                            </div>
                            <StatusBadge
                              tone={statusToneFromValue(sub.status)}
                              label={humanizeStatus(sub.status)}
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </TabsContent>

                <TabsContent value="dns" className="mt-3">
                  {detail.dnsRecords.length === 0 ? (
                    <p className="rounded-md border border-border bg-card p-4 text-sm text-muted-foreground">
                      No DNS records stored for this domain. Sync providers to import authoritative records.
                    </p>
                  ) : (
                    <>
                      {/* Desktop DNS table inside Sheet */}
                      <div className="hidden rounded-md border border-border bg-card sm:block">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead className="w-16">Type</TableHead>
                              <TableHead>Name</TableHead>
                              <TableHead>Target / Content</TableHead>
                              <TableHead className="w-16 text-right">TTL</TableHead>
                              <TableHead className="w-28">State</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {detail.dnsRecords.map((rec) => (
                              <TableRow key={rec.id}>
                                <TableCell className="font-mono text-xs font-medium">
                                  {rec.recordType}
                                </TableCell>
                                <TableCell className="max-w-36 truncate font-mono text-xs">
                                  {rec.name}
                                </TableCell>
                                <TableCell className="max-w-52 whitespace-normal break-all font-mono text-xs text-muted-foreground">
                                  {rec.priority !== null ? `${rec.priority} ` : ""}
                                  {rec.content}
                                </TableCell>
                                <TableCell className="text-right font-mono text-xs tabular-nums text-muted-foreground">
                                  {rec.ttl === 1 ? "Auto" : `${rec.ttl}s`}
                                </TableCell>
                                <TableCell>
                                  <div className="flex flex-wrap gap-1">
                                    <Badge
                                      variant="outline"
                                      className="text-[11px] font-normal"
                                    >
                                      {rec.proxied ? "Proxied" : "DNS only"}
                                    </Badge>
                                    {rec.isCriticalEmailOrVerify ? (
                                      <Badge
                                        variant="outline"
                                        className="border-[var(--status-info-border)] bg-[var(--status-info-bg)] text-[var(--status-info-fg)] text-[11px] font-normal"
                                      >
                                        Preserved
                                      </Badge>
                                    ) : null}
                                  </div>
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>

                      {/* Mobile DNS stacked cards inside Sheet */}
                      <div className="flex flex-col gap-2 sm:hidden">
                        {detail.dnsRecords.map((rec) => (
                          <div
                            key={rec.id}
                            className="flex flex-col gap-1.5 rounded-md border border-border bg-card p-3 text-xs min-w-0"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-mono font-semibold text-foreground">
                                {rec.recordType} · {rec.name}
                              </span>
                              <div className="flex flex-wrap gap-1">
                                <Badge variant="outline" className="text-[11px]">
                                  {rec.proxied ? "Proxied" : "DNS only"}
                                </Badge>
                                {rec.isCriticalEmailOrVerify ? (
                                  <Badge
                                    variant="outline"
                                    className="border-[var(--status-info-border)] bg-[var(--status-info-bg)] text-[var(--status-info-fg)] text-[11px]"
                                  >
                                    Preserved
                                  </Badge>
                                ) : null}
                              </div>
                            </div>
                            <span className="font-mono text-muted-foreground break-all">
                              {rec.priority !== null ? `${rec.priority} ` : ""}
                              {rec.content}
                            </span>
                            <span className="text-muted-foreground tabular-nums">
                              Source: {rec.sourceProvider} · TTL:{" "}
                              {rec.ttl === 1 ? "Auto" : `${rec.ttl}s`}
                            </span>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </TabsContent>

                <TabsContent value="activity" className="mt-3">
                  {detail.recentJobs.length === 0 ? (
                    <div className="flex items-center gap-2 rounded-md border border-border bg-card p-4 text-sm text-muted-foreground">
                      <ClockIcon className="size-4 shrink-0" aria-hidden="true" />
                      <span>
                        No automation jobs recorded for {detail.fqdn} yet.
                      </span>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2">
                      {detail.recentJobs.map((job) => (
                        <div
                          key={job.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card p-3 text-xs"
                        >
                          <div className="flex flex-col gap-0.5 min-w-0">
                            <span className="font-medium text-foreground capitalize">
                              {job.jobType.replace(/_/g, " ")}
                            </span>
                            <span className="text-muted-foreground">
                              Step: {job.currentStep}
                              {job.errorMessage ? ` · ${job.errorMessage}` : ""}
                            </span>
                          </div>
                          <StatusBadge
                            tone={statusToneFromValue(job.state)}
                            label={humanizeStatus(job.state)}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </TabsContent>
              </Tabs>
            </>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
