"use client";

import * as React from "react";
import { DownloadIcon, FileClockIcon, SearchIcon } from "lucide-react";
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
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export interface AuditEventItem {
  id: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  outcome: "success" | "denied" | "failure";
  actorUserId: string | null;
  ipAddress: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(new Date(iso));
}

export function AuditClient({
  initialEvents,
}: {
  initialEvents: AuditEventItem[];
}) {
  const [search, setSearch] = React.useState("");
  const [outcome, setOutcome] = React.useState("all");
  const [category, setCategory] = React.useState("all");

  const filtered = initialEvents.filter((ev) => {
    if (outcome !== "all" && ev.outcome !== outcome) return false;
    if (
      category !== "all" &&
      !ev.action.toLowerCase().startsWith(category.toLowerCase())
    ) {
      return false;
    }
    if (search.trim()) {
      const hay = `${ev.action} ${ev.resourceType} ${ev.resourceId ?? ""}`.toLowerCase();
      if (!hay.includes(search.trim().toLowerCase())) return false;
    }
    return true;
  });

  function buildExportHref(format: "csv" | "json") {
    const params = new URLSearchParams();
    if (outcome !== "all") params.set("outcome", outcome);
    if (category !== "all") params.set("action", category);
    if (search.trim()) params.set("q", search.trim());
    if (format === "csv") params.set("format", "csv");
    else {
      params.set("format", "json");
      params.set("download", "1");
    }
    return `/api/audit?${params.toString()}`;
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            Security & Audit Log
          </h1>
          <p className="text-sm text-muted-foreground">
            Immutable, secret-redacted trail of authentication, RBAC denials, provider changes, DNS edits, and approvals.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline" size="sm">
            <a href={buildExportHref("csv")}>
              <DownloadIcon className="size-4" aria-hidden="true" />
              <span>Export CSV</span>
            </a>
          </Button>
          <Button asChild variant="outline" size="sm">
            <a href={buildExportHref("json")}>
              <DownloadIcon className="size-4" aria-hidden="true" />
              <span>Export JSON</span>
            </a>
          </Button>
        </div>
      </div>

      {/* Filters */}
      <Card className="border-border bg-card shadow-none">
        <CardContent className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-12">
          <div className="relative sm:col-span-6">
            <SearchIcon
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search action or domain resource…"
              aria-label="Search audit events"
              className="pl-9"
            />
          </div>
          <div className="sm:col-span-3">
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger className="w-full" aria-label="Filter by category">
                <SelectValue placeholder="All categories" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="all">All categories</SelectItem>
                  <SelectItem value="authz.">Authorization</SelectItem>
                  <SelectItem value="provider.">Providers</SelectItem>
                  <SelectItem value="domain">Domains</SelectItem>
                  <SelectItem value="automation.">Automation</SelectItem>
                  <SelectItem value="subdomain.">Subdomains</SelectItem>
                  <SelectItem value="workspace.">Workspace</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
          <div className="sm:col-span-3">
            <Select value={outcome} onValueChange={setOutcome}>
              <SelectTrigger className="w-full" aria-label="Filter by outcome">
                <SelectValue placeholder="All outcomes" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="all">All outcomes</SelectItem>
                  <SelectItem value="success">Success</SelectItem>
                  <SelectItem value="denied">Denied</SelectItem>
                  <SelectItem value="failure">Failure</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      {filtered.length === 0 ? (
        <Empty className="border border-dashed border-border bg-card py-12">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FileClockIcon className="size-5" aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>No audit events recorded</EmptyTitle>
            <EmptyDescription>
              Audit records populate automatically as workspace operators connect providers and automate infrastructure.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <Card className="hidden border-border bg-card shadow-none md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Timestamp</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead>Resource</TableHead>
                  <TableHead>Outcome</TableHead>
                  <TableHead>Details</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((ev) => (
                  <TableRow key={ev.id}>
                    <TableCell className="text-xs font-mono tabular-nums text-muted-foreground">
                      {formatDateTime(ev.createdAt)}
                    </TableCell>
                    <TableCell className="font-mono text-xs font-medium text-foreground">
                      {ev.action}
                    </TableCell>
                    <TableCell className="text-xs text-foreground">
                      <span className="capitalize">{ev.resourceType}</span>
                      {ev.resourceId ? (
                        <span className="block font-mono text-muted-foreground">
                          {ev.resourceId}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      <StatusBadge
                        tone={statusToneFromValue(ev.outcome)}
                        label={ev.outcome}
                      />
                    </TableCell>
                    <TableCell className="max-w-72 truncate font-mono text-[11px] text-muted-foreground">
                      {Object.keys(ev.metadata).length > 0
                        ? JSON.stringify(ev.metadata)
                        : "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>

          <div className="flex flex-col gap-2 md:hidden">
            {filtered.map((ev) => (
              <Card
                key={ev.id}
                className="border-border bg-card shadow-none min-w-0"
              >
                <CardHeader className="pb-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                    <CardTitle className="font-mono text-xs font-semibold break-all">
                      {ev.action}
                    </CardTitle>
                    <StatusBadge
                      tone={statusToneFromValue(ev.outcome)}
                      label={ev.outcome}
                    />
                  </div>
                  <CardDescription className="text-xs tabular-nums">
                    {formatDateTime(ev.createdAt)} · {ev.resourceType}
                    {ev.resourceId ? ` (${ev.resourceId})` : ""}
                  </CardDescription>
                </CardHeader>
                {Object.keys(ev.metadata).length > 0 ? (
                  <CardContent className="pt-0 text-[11px] font-mono text-muted-foreground break-all">
                    {JSON.stringify(ev.metadata)}
                  </CardContent>
                ) : null}
              </Card>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
