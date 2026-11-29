"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangleIcon,
  GlobeIcon,
  LayersIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";
import { PROVIDER_CATALOG } from "@/lib/providers/metadata";
import type { DomainListItem } from "@/lib/sync/discovery";
import { StatusBadge, statusToneFromValue } from "@/components/shared/status-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { DomainDetailSheet } from "./domain-detail-sheet";

export interface DomainFiltersState {
  q: string;
  registrar: string;
  status: string;
  sort: "fqdn" | "expiresAt" | "status" | "updatedAt";
}

function formatRegistrarLabel(provider: string): string {
  if (provider === "external_unconnected") return "Manual";
  if (provider in PROVIDER_CATALOG) {
    return PROVIDER_CATALOG[provider as keyof typeof PROVIDER_CATALOG].displayName;
  }
  return provider;
}

function formatShortDate(iso: string | null): string {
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

export function DomainsClient({
  workspaceId = "default",
  initialDomains,
  initialFilters,
  initialSelectedDomainId,
  initialSyncErrors = [],
  hasConnectedProviders = false,
  canSync,
  canRunAutomation,
  canApproveNameservers,
}: {
  workspaceId?: string;
  initialDomains: DomainListItem[];
  initialFilters: DomainFiltersState;
  initialSelectedDomainId: string | null;
  initialSyncErrors?: Array<{ provider: string; message: string }>;
  hasConnectedProviders?: boolean;
  canSync: boolean;
  canRunAutomation: boolean;
  canApproveNameservers: boolean;
}) {
  const router = useRouter();
  const [domains, setDomains] = React.useState<DomainListItem[]>(initialDomains);
  const [syncErrors, setSyncErrors] =
    React.useState<Array<{ provider: string; message: string }>>(
      initialSyncErrors,
    );
  const [searchText, setSearchText] = React.useState(initialFilters.q);
  const [registrar, setRegistrar] = React.useState(initialFilters.registrar);
  const [status, setStatus] = React.useState(initialFilters.status);
  const [sort, setSort] = React.useState<DomainFiltersState["sort"]>(
    initialFilters.sort,
  );
  const [isSyncing, setIsSyncing] = React.useState(false);
  const [isBulkProtecting, setIsBulkProtecting] = React.useState(false);
  const [isFetchingList, setIsFetchingList] = React.useState(false);
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(new Set());

  const [detailDomainId, setDetailDomainId] = React.useState<string | null>(
    initialSelectedDomainId,
  );
  const [addOpen, setAddOpen] = React.useState(false);
  const [manualFqdn, setManualFqdn] = React.useState("");
  const [manualRegistrarHint, setManualRegistrarHint] = React.useState("auto");
  const [manualError, setManualError] = React.useState<string | null>(null);
  const [isAdding, setIsAdding] = React.useState(false);
  const autoSyncedRef = React.useRef(false);

  const fetchFilteredDomains = React.useCallback(
    async (next: DomainFiltersState) => {
      setIsFetchingList(true);
      try {
        const params = new URLSearchParams();
        if (next.q.trim()) params.set("q", next.q.trim());
        if (next.registrar !== "all") params.set("registrar", next.registrar);
        if (next.status !== "all") params.set("status", next.status);
        if (next.sort !== "fqdn") params.set("sort", next.sort);
        if (detailDomainId) params.set("domain", detailDomainId);

        const qs = params.toString();
        router.replace(qs ? `/domains?${qs}` : "/domains", { scroll: false });

        const apiParams = new URLSearchParams();
        if (next.q.trim()) apiParams.set("q", next.q.trim());
        if (next.registrar !== "all") apiParams.set("registrar", next.registrar);
        if (next.status !== "all") apiParams.set("status", next.status);
        apiParams.set("sort", next.sort);

        const res = await fetch(`/api/domains?${apiParams.toString()}`);
        if (res.ok) {
          const data = (await res.json()) as { domains: DomainListItem[] };
          setDomains(data.domains);
          setSelectedIds(new Set());
        }
      } finally {
        setIsFetchingList(false);
      }
    },
    [detailDomainId, router],
  );

  // Sync filtered query after brief debounce when search text changes
  const isFirstRender = React.useRef(true);
  React.useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      void fetchFilteredDomains({ q: searchText, registrar, status, sort });
    }, 220);
    return () => window.clearTimeout(timer);
  }, [searchText, registrar, status, sort, fetchFilteredDomains]);

  const hasFilters =
    searchText.trim().length > 0 || registrar !== "all" || status !== "all";

  const handleSyncProviders = React.useCallback(
    async (opts?: { silent?: boolean }) => {
      setIsSyncing(true);
      try {
        const res = await fetch("/api/domains/sync", {
          method: "POST",
          signal: AbortSignal.timeout(12_000),
        });
        const data = (await res.json().catch(() => ({}))) as {
          syncedConnections?: number;
          discoveredDomains?: number;
          domains?: DomainListItem[];
          errors?: Array<{ provider: string; message: string }>;
          error?: string;
        };
        if (!res.ok) {
          if (!opts?.silent) {
            toast.error(data.error ?? "Provider sync failed.");
          }
          return;
        }

        const nextErrors = data.errors ?? [];
        setSyncErrors(nextErrors);

        if (Array.isArray(data.domains) && !hasFilters) {
          setDomains(data.domains);
        } else {
          await fetchFilteredDomains({ q: searchText, registrar, status, sort });
        }

        if (!opts?.silent) {
          if (nextErrors.length > 0) {
            toast.warning(
              `Synced ${data.discoveredDomains ?? 0} domain(s) with ${nextErrors.length} provider warning(s).`,
            );
          } else {
            toast.success(
              `Synced ${data.discoveredDomains ?? 0} domain(s) across ${data.syncedConnections ?? 0} provider(s).`,
            );
          }
        }
      } catch (err) {
        const msg =
          err instanceof Error && err.name === "TimeoutError"
            ? "Sync timed out waiting for a provider API."
            : "Provider sync could not complete.";
        setSyncErrors([{ provider: "sync", message: msg }]);
        if (!opts?.silent) {
          toast.error(msg);
        }
      } finally {
        setIsSyncing(false);
      }
    },
    [fetchFilteredDomains, hasFilters, registrar, searchText, sort, status],
  );

  // Automatically sync domains when the dashboard is opened in a session or when local cache is empty
  React.useEffect(() => {
    if (!canSync || !hasConnectedProviders || autoSyncedRef.current) return;
    autoSyncedRef.current = true;
    try {
      const cacheKey = `dymn_auto_sync_${workspaceId}`;
      const prevTs = Number(window.sessionStorage.getItem(cacheKey) ?? "0");
      const shouldSync =
        initialDomains.length === 0 || Date.now() - prevTs > 60_000;
      if (!shouldSync) return;
      window.sessionStorage.setItem(cacheKey, String(Date.now()));
    } catch {
      // sessionStorage unavailable -> sync once
    }

    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/domains/sync", {
          method: "POST",
          signal: AbortSignal.timeout(12_000),
        });
        if (!res.ok || cancelled) return;
        const data = (await res.json().catch(() => ({}))) as {
          domains?: DomainListItem[];
          errors?: Array<{ provider: string; message: string }>;
        };
        if (cancelled) return;
        setSyncErrors(data.errors ?? []);
        if (Array.isArray(data.domains) && !hasFilters) {
          setDomains(data.domains);
        }
      } catch {
        // Silent background refresh on mount; manual Sync button reports interactive errors
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    canSync,
    hasConnectedProviders,
    hasFilters,
    initialDomains.length,
    workspaceId,
  ]);

  // Live background auto-refresh polling whenever any domain has pending NS/Cloudflare/SSL propagation
  const hasPendingDomains = domains.some(
    (d) =>
      d.overallStatus === "configuring" ||
      d.cloudflareStatus === "pending_ns" ||
      d.sslStatus === "pending",
  );
  React.useEffect(() => {
    if (!canSync || !hasConnectedProviders || !hasPendingDomains) return;

    let cancelled = false;
    let polls = 0;
    const interval = window.setInterval(() => {
      if (cancelled || document.hidden || polls >= 10) return;
      polls += 1;
      void (async () => {
        try {
          const res = await fetch("/api/domains/sync", {
            method: "POST",
            signal: AbortSignal.timeout(12_000),
          });
          if (!res.ok || cancelled) return;
          const data = (await res.json().catch(() => ({}))) as {
            domains?: DomainListItem[];
            errors?: Array<{ provider: string; message: string }>;
          };
          if (cancelled) return;
          setSyncErrors(data.errors ?? []);
          if (Array.isArray(data.domains) && !hasFilters) {
            setDomains(data.domains);
          }
        } catch {
          // Silent live refresh poll
        }
      })();
    }, 12_000);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [canSync, hasConnectedProviders, hasFilters, hasPendingDomains]);

  async function handleBulkProtectSelected() {
    if (selectedIds.size === 0) return;
    setIsBulkProtecting(true);
    try {
      const res = await fetch("/api/domains/bulk-protect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ domainIds: Array.from(selectedIds) }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        jobs?: Array<{ id: string }>;
        errors?: Array<{ fqdn?: string; message: string }>;
        error?: string;
      };
      if (!res.ok) {
        toast.error(data.error ?? "Bulk protection request failed.");
        return;
      }

      const okCount = data.jobs?.length ?? 0;
      const errCount = data.errors?.length ?? 0;
      toast.success(
        errCount > 0
          ? `Prepared ${okCount} Cloudflare protection workflow(s); ${errCount} skipped with notices.`
          : `Prepared ${okCount} Cloudflare protection workflow(s). Review & approve under Automation.`,
      );
      setSelectedIds(new Set());
      await fetchFilteredDomains({ q: searchText, registrar, status, sort });
      router.refresh();
    } finally {
      setIsBulkProtecting(false);
    }
  }

  async function handleAddManualDomain(e: React.FormEvent) {
    e.preventDefault();
    setManualError(null);
    if (!manualFqdn.trim()) {
      setManualError("Enter a domain name such as example.com.");
      return;
    }
    setIsAdding(true);
    try {
      const res = await fetch("/api/domains", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fqdn: manualFqdn.trim(),
          registrarHint:
            manualRegistrarHint !== "auto" ? manualRegistrarHint : undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        domain?: DomainListItem;
        error?: string;
      };
      if (!res.ok || !data.domain) {
        setManualError(data.error ?? "Could not add domain.");
        return;
      }
      toast.success(`Added ${data.domain.fqdn} to workspace.`);
      setManualFqdn("");
      setManualRegistrarHint("auto");
      setAddOpen(false);
      await fetchFilteredDomains({ q: searchText, registrar, status, sort });
      router.refresh();
    } finally {
      setIsAdding(false);
    }
  }

  function toggleRowSelection(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAll(checked: boolean) {
    if (checked) {
      setSelectedIds(new Set(domains.map((d) => d.id)));
    } else {
      setSelectedIds(new Set());
    }
  }

  const allSelected = domains.length > 0 && selectedIds.size === domains.length;

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">
              Unified Domain Manager
            </h1>
            <Badge variant="outline" className="tabular-nums font-normal">
              {domains.length} domain{domains.length === 1 ? "" : "s"}
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            Discover, deduplicate, and inspect domains across all connected registrars, Cloudflare, and Vercel.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canSync ? (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setManualError(null);
                  setManualFqdn("");
                  setAddOpen(true);
                }}
              >
                <PlusIcon className="size-4" aria-hidden="true" />
                <span>Add Domain</span>
              </Button>
              <Button
                type="button"
                disabled={isSyncing}
                onClick={() => void handleSyncProviders()}
              >
                {isSyncing ? (
                  <>
                    <Spinner className="size-4" />
                    <span>Syncing…</span>
                  </>
                ) : (
                  <>
                    <RefreshCwIcon className="size-4" aria-hidden="true" />
                    <span>Sync Providers</span>
                  </>
                )}
              </Button>
            </>
          ) : null}
        </div>
      </div>

      {/* Provider Sync Diagnostic Warnings */}
      {syncErrors.length > 0 ? (
        <Alert>
          <AlertTriangleIcon className="size-4" />
          <AlertTitle>Some providers reported sync warnings</AlertTitle>
          <AlertDescription className="flex flex-col gap-2 text-xs">
            <ul className="flex flex-col gap-1">
              {syncErrors.map((err, idx) => (
                <li key={`${err.provider}-${idx}`}>
                  <span className="font-medium capitalize">{err.provider}:</span>{" "}
                  {err.message}
                </li>
              ))}
            </ul>
            <div>
              <Button asChild size="xs" variant="outline">
                <Link href="/providers">Review Provider Connections</Link>
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      ) : null}

      {/* Filter & Sort Controls */}
      <Card className="border-border bg-card shadow-none">
        <CardContent className="p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12">
            <div className="relative lg:col-span-5">
              <SearchIcon
                className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Search domains…"
                aria-label="Search domains"
                className="pl-9"
              />
            </div>

            <div className="lg:col-span-2">
              <Select
                value={registrar}
                onValueChange={(v) => setRegistrar(v)}
              >
                <SelectTrigger className="w-full" aria-label="Filter by registrar">
                  <SelectValue placeholder="Registrar" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="all">All registrars</SelectItem>
                    <SelectItem value="godaddy">GoDaddy</SelectItem>
                    <SelectItem value="namecheap">Namecheap</SelectItem>
                    <SelectItem value="namecom">Name.com</SelectItem>
                    <SelectItem value="external_unconnected">
                      Manual / External
                    </SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>

            <div className="lg:col-span-3">
              <Select value={status} onValueChange={(v) => setStatus(v)}>
                <SelectTrigger className="w-full" aria-label="Filter by status">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="all">All statuses</SelectItem>
                    <SelectItem value="connected">Connected & Ready</SelectItem>
                    <SelectItem value="protected">Cloudflare Protected</SelectItem>
                    <SelectItem value="action_required">Action Required</SelectItem>
                    <SelectItem value="configuring">Configuring</SelectItem>
                    <SelectItem value="degraded">Degraded</SelectItem>
                    <SelectItem value="discovered">Discovered</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>

            <div className="lg:col-span-2">
              <Select
                value={sort}
                onValueChange={(v) =>
                  setSort(v as DomainFiltersState["sort"])
                }
              >
                <SelectTrigger className="w-full" aria-label="Sort domains">
                  <SelectValue placeholder="Sort by" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="fqdn">Name (A–Z)</SelectItem>
                    <SelectItem value="expiresAt">Expiration date</SelectItem>
                    <SelectItem value="status">Status</SelectItem>
                    <SelectItem value="updatedAt">Recently updated</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
          </div>

          {hasFilters ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <SlidersHorizontalIcon className="size-3.5" aria-hidden="true" />
                Active filters applied
                {isFetchingList ? " (updating…)" : ""}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => {
                  setSearchText("");
                  setRegistrar("all");
                  setStatus("all");
                  setSort("fqdn");
                }}
              >
                <XIcon className="size-3.5" aria-hidden="true" />
                Clear filters
              </Button>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* Bulk Action Toolbar */}
      {selectedIds.size > 0 ? (
        <div
          role="region"
          aria-label="Bulk actions"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-accent/60 px-4 py-2.5 text-sm"
        >
          <span className="font-medium text-foreground tabular-nums">
            {selectedIds.size} domain{selectedIds.size === 1 ? "" : "s"} selected
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {canRunAutomation ? (
              <Button
                type="button"
                size="sm"
                disabled={isBulkProtecting}
                onClick={() => void handleBulkProtectSelected()}
              >
                <ShieldCheckIcon className="size-3.5" aria-hidden="true" />
                <span>
                  {isBulkProtecting
                    ? "Preparing…"
                    : "Bulk Protect Selected"}
                </span>
              </Button>
            ) : null}
            {canSync ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isSyncing}
                onClick={() => void handleSyncProviders()}
              >
                <RefreshCwIcon className="size-3.5" aria-hidden="true" />
                <span>Re-sync Workspace</span>
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setSelectedIds(new Set())}
            >
              Clear selection
            </Button>
          </div>
        </div>
      ) : null}

      {/* Empty State or Domain Views */}
      {domains.length === 0 ? (
        <Empty className="border border-dashed border-border bg-card py-12">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <GlobeIcon className="size-5" aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>
              {hasFilters ? "No matching domains" : "No domains discovered yet"}
            </EmptyTitle>
            <EmptyDescription>
              {hasFilters
                ? "Try clearing your search or status filter."
                : "Connect a registrar, Cloudflare, or Vercel account and click Sync Providers to import your domains without duplicates."}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent className="flex flex-wrap items-center justify-center gap-2">
            {hasFilters ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setSearchText("");
                  setRegistrar("all");
                  setStatus("all");
                }}
              >
                Clear Filters
              </Button>
            ) : (
              <>
                <Button asChild variant="outline">
                  <Link href="/providers">Connect Providers</Link>
                </Button>
                {canSync ? (
                  <Button
                    type="button"
                    disabled={isSyncing}
                    onClick={() => void handleSyncProviders()}
                  >
                    {isSyncing ? "Syncing…" : "Sync Providers"}
                  </Button>
                ) : null}
              </>
            )}
          </EmptyContent>
        </Empty>
      ) : (
        <>
          {/* Desktop / Tablet Table */}
          <Card className="hidden border-border bg-card shadow-none md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10">
                    <Checkbox
                      checked={allSelected}
                      onCheckedChange={(checked) =>
                        toggleSelectAll(checked === true)
                      }
                      aria-label="Select all domains"
                    />
                  </TableHead>
                  <TableHead>Domain</TableHead>
                  <TableHead>Registrar</TableHead>
                  <TableHead>Expires</TableHead>
                  <TableHead>Nameservers</TableHead>
                  <TableHead>Cloudflare</TableHead>
                  <TableHead>Vercel</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {domains.map((domain) => {
                  const checked = selectedIds.has(domain.id);
                  return (
                    <TableRow
                      key={domain.id}
                      data-state={checked ? "selected" : undefined}
                    >
                      <TableCell>
                        <Checkbox
                          checked={checked}
                          onCheckedChange={() => toggleRowSelection(domain.id)}
                          aria-label={`Select ${domain.fqdn}`}
                        />
                      </TableCell>
                      <TableCell>
                        <button
                          type="button"
                          onClick={() => setDetailDomainId(domain.id)}
                          className="flex flex-col text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xs"
                        >
                          <span className="font-mono text-sm font-medium text-foreground hover:text-primary">
                            {domain.fqdn}
                          </span>
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {domain.subdomainCount} subdomain
                            {domain.subdomainCount === 1 ? "" : "s"}
                          </span>
                        </button>
                      </TableCell>
                      <TableCell className="text-sm text-foreground">
                        {formatRegistrarLabel(domain.registrarProvider)}
                      </TableCell>
                      <TableCell className="text-xs tabular-nums text-muted-foreground">
                        <div className="flex flex-col">
                          <span className="text-foreground">
                            {formatShortDate(domain.expiresAt)}
                          </span>
                          {domain.autoRenew !== null ? (
                            <span>
                              {domain.autoRenew ? "Auto-renew on" : "Auto-renew off"}
                            </span>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell className="max-w-44 text-xs font-mono text-muted-foreground">
                        {domain.nameservers.length > 0 ? (
                          <div className="flex items-center gap-1.5">
                            <span className="truncate">
                              {domain.nameservers[0]}
                            </span>
                            {domain.nameservers.length > 1 ? (
                              <Badge variant="outline" className="text-[11px]">
                                +{domain.nameservers.length - 1}
                              </Badge>
                            ) : null}
                          </div>
                        ) : (
                          <span>—</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <StatusBadge
                          tone={statusToneFromValue(domain.cloudflareStatus)}
                          label={humanizeStatus(domain.cloudflareStatus)}
                        />
                      </TableCell>
                      <TableCell className="max-w-40 text-xs">
                        {domain.vercelProjects.length > 0 ? (
                          <span className="truncate block font-medium text-foreground">
                            {domain.vercelProjects.join(", ")}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">Unmapped</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <StatusBadge
                          tone={statusToneFromValue(domain.overallStatus)}
                          label={humanizeStatus(domain.overallStatus)}
                        />
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setDetailDomainId(domain.id)}
                        >
                          Inspect
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </Card>

          {/* Mobile Stacked Cards */}
          <div className="flex flex-col gap-3 md:hidden">
            {domains.map((domain) => {
              const checked = selectedIds.has(domain.id);
              return (
                <Card
                  key={domain.id}
                  className="border-border bg-card shadow-none min-w-0"
                >
                  <CardHeader className="pb-3">
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <Checkbox
                          checked={checked}
                          onCheckedChange={() => toggleRowSelection(domain.id)}
                          aria-label={`Select ${domain.fqdn}`}
                          className="mt-1"
                        />
                        <div className="flex flex-col gap-1 min-w-0">
                          <CardTitle className="font-mono text-base font-semibold break-all">
                            {domain.fqdn}
                          </CardTitle>
                          <span className="text-xs text-muted-foreground">
                            {formatRegistrarLabel(domain.registrarProvider)} · Expires{" "}
                            {formatShortDate(domain.expiresAt)}
                          </span>
                        </div>
                      </div>
                      <StatusBadge
                        tone={statusToneFromValue(domain.overallStatus)}
                        label={humanizeStatus(domain.overallStatus)}
                        className="shrink-0 max-w-full whitespace-normal text-left"
                      />
                    </div>
                  </CardHeader>

                  <CardContent className="grid grid-cols-2 gap-3 pb-3 text-xs">
                    <div className="flex flex-col gap-1 min-w-0">
                      <span className="flex items-center gap-1 text-muted-foreground">
                        <ShieldCheckIcon className="size-3.5" aria-hidden="true" />
                        Cloudflare
                      </span>
                      <div>
                        <StatusBadge
                          tone={statusToneFromValue(domain.cloudflareStatus)}
                          label={humanizeStatus(domain.cloudflareStatus)}
                        />
                      </div>
                    </div>

                    <div className="flex flex-col gap-1 min-w-0">
                      <span className="flex items-center gap-1 text-muted-foreground">
                        <LayersIcon className="size-3.5" aria-hidden="true" />
                        Vercel
                      </span>
                      <span className="font-medium text-foreground truncate">
                        {domain.vercelProjects.length > 0
                          ? domain.vercelProjects.join(", ")
                          : "Unmapped"}
                      </span>
                    </div>

                    <div className="col-span-2 flex flex-col gap-0.5 min-w-0">
                      <span className="text-muted-foreground">Nameservers</span>
                      <span className="font-mono text-foreground break-all">
                        {domain.nameservers.length > 0
                          ? domain.nameservers.join(", ")
                          : "—"}
                      </span>
                    </div>
                  </CardContent>

                  <CardFooter className="border-t border-border pt-3">
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full min-h-11"
                      onClick={() => setDetailDomainId(domain.id)}
                    >
                      Inspect Domain
                    </Button>
                  </CardFooter>
                </Card>
              );
            })}
          </div>
        </>
      )}

      {/* Add Manual Domain Dialog */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add Domain Manually</DialogTitle>
            <DialogDescription>
              Register a domain whose registrar is not directly connected. You can still configure Cloudflare zones, inspect DNS records, and connect Vercel projects.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={(e) => void handleAddManualDomain(e)} noValidate>
            <FieldGroup className="gap-4 py-2">
              <Field data-invalid={manualError ? true : undefined}>
                <FieldLabel htmlFor="manual-domain-fqdn">Domain Name</FieldLabel>
                <Input
                  id="manual-domain-fqdn"
                  value={manualFqdn}
                  onChange={(e) => setManualFqdn(e.target.value)}
                  placeholder="example.com"
                  autoComplete="off"
                />
                <FieldDescription>
                  Enter an apex domain without protocol or path.
                </FieldDescription>
                {manualError ? <FieldError>{manualError}</FieldError> : null}
              </Field>
              <Field>
                <FieldLabel htmlFor="manual-domain-registrar">
                  Registrar (optional)
                </FieldLabel>
                <Select
                  value={manualRegistrarHint}
                  onValueChange={setManualRegistrarHint}
                >
                  <SelectTrigger id="manual-domain-registrar" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="auto">
                        Auto-detect connected registrar / RDAP
                      </SelectItem>
                      <SelectItem value="namecheap">Namecheap</SelectItem>
                      <SelectItem value="godaddy">GoDaddy</SelectItem>
                      <SelectItem value="namecom">Name.com</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <FieldDescription>
                  Auto-links to GoDaddy if owned by your connected account, or adds 1-click NS portal links.
                </FieldDescription>
              </Field>
            </FieldGroup>

            <DialogFooter className="mt-4">
              <Button
                type="button"
                variant="outline"
                onClick={() => setAddOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={isAdding}>
                {isAdding ? (
                  <>
                    <Spinner className="size-4" />
                    <span>Adding…</span>
                  </>
                ) : (
                  <span>Add Domain</span>
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Domain Detail Drawer / Sheet */}
      <DomainDetailSheet
        key={detailDomainId ?? "closed"}
        domainId={detailDomainId}
        open={Boolean(detailDomainId)}
        onOpenChange={(open) => {
          if (!open) setDetailDomainId(null);
        }}
        canRunAutomation={canRunAutomation}
        canApproveNameservers={canApproveNameservers}
        onDomainUpdated={() => {
          void fetchFilteredDomains({ q: searchText, registrar, status, sort });
          router.refresh();
        }}
      />
    </div>
  );
}
