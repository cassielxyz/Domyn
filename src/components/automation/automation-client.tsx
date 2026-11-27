"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  ActivityIcon,
  AlertTriangleIcon,
  CheckCircle2Icon,
  ClockIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  XCircleIcon,
} from "lucide-react";
import { toast } from "sonner";
import type { AutomationJobDto } from "@/lib/automation/engine";
import type { RollbackRunbook } from "@/lib/automation/workflows/bulk-sync";
import { StatusBadge, statusToneFromValue } from "@/components/shared/status-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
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
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

function buildClientRunbook(job: AutomationJobDto): RollbackRunbook {
  const snap = job.rollbackSnapshot as {
    originalNameservers?: string[];
    originalDnsRecords?: unknown[];
  } | null;
  const originalNs = Array.isArray(snap?.originalNameservers)
    ? snap.originalNameservers.map(String)
    : [];
  const count = Array.isArray(snap?.originalDnsRecords)
    ? snap.originalDnsRecords.length
    : 0;

  if (!snap || originalNs.length === 0) {
    return {
      available: false,
      summary: "No nameservers altered yet by this workflow.",
      originalNameservers: [],
      originalDnsRecordCount: count,
      steps: [
        "No registrar nameserver rollback is necessary.",
        "Retry or cancel the job safely if desired.",
      ],
    };
  }
  return {
    available: true,
    summary: `Captured ${count} snapshot record(s) and original NS: ${originalNs.join(", ")}.`,
    originalNameservers: originalNs,
    originalDnsRecordCount: count,
    steps: [
      `Confirm your original DNS host retains all ${count} snapshot DNS record(s).`,
      `Revert registrar nameservers for ${job.domainFqdn ?? "domain"} to: ${originalNs.join(", ")}.`,
      "Wait for authoritative DNS propagation and re-sync in Domyn.",
    ],
  };
}

function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

export function AutomationClient({
  initialJobs,
  canRunAutomation,
  canApproveNameservers,
}: {
  initialJobs: AutomationJobDto[];
  canRunAutomation: boolean;
  canApproveNameservers: boolean;
}) {
  const router = useRouter();
  const [jobs, setJobs] = React.useState(initialJobs);
  const [stateFilter, setStateFilter] = React.useState("all");
  const [selectedJob, setSelectedJob] = React.useState<AutomationJobDto | null>(
    null,
  );
  const [loadingDetail, setLoadingDetail] = React.useState(false);
  const [busyJobId, setBusyJobId] = React.useState<string | null>(null);

  async function refreshJobs() {
    const res = await fetch("/api/jobs");
    if (res.ok) {
      const data = (await res.json()) as { jobs: AutomationJobDto[] };
      setJobs(data.jobs);
    }
    router.refresh();
  }

  async function inspectJob(jobId: string) {
    setLoadingDetail(true);
    try {
      const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`);
      if (res.ok) {
        const data = (await res.json()) as { job: AutomationJobDto };
        setSelectedJob(data.job);
      }
    } finally {
      setLoadingDetail(false);
    }
  }

  async function performAction(
    job: AutomationJobDto,
    action: "approve" | "retry" | "cancel",
  ) {
    setBusyJobId(job.id);
    try {
      const init: RequestInit =
        action === "approve"
          ? {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                approved: true,
                confirmDnssecHandled: true,
                removeDnssecViaApi: true,
              }),
            }
          : { method: "POST" };

      const res = await fetch(
        `/api/jobs/${encodeURIComponent(job.id)}/${action}`,
        init,
      );
      const data = (await res.json().catch(() => ({}))) as {
        job?: AutomationJobDto;
        error?: string;
      };
      if (!res.ok || !data.job) {
        toast.error(data.error ?? `Action ${action} failed.`);
        return;
      }
      toast.success(`Job updated: ${data.job.state.replace(/_/g, " ")}.`);
      setSelectedJob(data.job);
      await refreshJobs();
    } finally {
      setBusyJobId(null);
    }
  }

  const filtered = jobs.filter((j) =>
    stateFilter === "all" ? true : j.state === stateFilter,
  );

  const counts = {
    awaitingApproval: jobs.filter((j) => j.state === "awaiting_approval").length,
    manual: jobs.filter((j) => j.state === "requires_manual_action").length,
    active: jobs.filter((j) =>
      ["pending", "validating", "configuring", "propagating", "verifying"].includes(
        j.state,
      ),
    ).length,
    completed: jobs.filter((j) => j.state === "completed").length,
  };

  const runbook = selectedJob ? buildClientRunbook(selectedJob) : null;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            Automation Queue & Recovery
          </h1>
          <p className="text-sm text-muted-foreground">
            Inspect state-driven workflows, approve nameserver cutovers, retry stalled steps, and review rollback runbooks.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={() => void refreshJobs()}
        >
          <RefreshCwIcon className="size-4" aria-hidden="true" />
          <span>Refresh Queue</span>
        </Button>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="border-border bg-card shadow-none">
          <CardHeader className="pb-1">
            <CardDescription className="text-xs">Awaiting Approval</CardDescription>
            <CardTitle className="text-2xl tabular-nums">
              {counts.awaitingApproval}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card className="border-border bg-card shadow-none">
          <CardHeader className="pb-1">
            <CardDescription className="text-xs">In Progress</CardDescription>
            <CardTitle className="text-2xl tabular-nums">{counts.active}</CardTitle>
          </CardHeader>
        </Card>
        <Card className="border-border bg-card shadow-none">
          <CardHeader className="pb-1">
            <CardDescription className="text-xs">Manual Required</CardDescription>
            <CardTitle className="text-2xl tabular-nums">{counts.manual}</CardTitle>
          </CardHeader>
        </Card>
        <Card className="border-border bg-card shadow-none">
          <CardHeader className="pb-1">
            <CardDescription className="text-xs">Completed</CardDescription>
            <CardTitle className="text-2xl tabular-nums">
              {counts.completed}
            </CardTitle>
          </CardHeader>
        </Card>
      </div>

      {/* Filter Bar */}
      <Card className="border-border bg-card shadow-none">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
          <span className="text-xs text-muted-foreground tabular-nums">
            Showing {filtered.length} of {jobs.length} automation job(s)
          </span>
          <div className="w-full sm:w-56">
            <Select value={stateFilter} onValueChange={setStateFilter}>
              <SelectTrigger aria-label="Filter jobs by state" className="w-full">
                <SelectValue placeholder="All states" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="all">All states</SelectItem>
                  <SelectItem value="awaiting_approval">Awaiting approval</SelectItem>
                  <SelectItem value="requires_manual_action">
                    Requires manual action
                  </SelectItem>
                  <SelectItem value="propagating">Propagating</SelectItem>
                  <SelectItem value="completed">Completed</SelectItem>
                  <SelectItem value="failed">Failed</SelectItem>
                  <SelectItem value="cancelled">Cancelled</SelectItem>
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
              <ActivityIcon className="size-5" aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>No automation jobs match this view</EmptyTitle>
            <EmptyDescription>
              Run Cloudflare Protection, Vercel attachment, or bulk automation on your domains to inspect live job steps here.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <Card className="hidden border-border bg-card shadow-none md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Workflow</TableHead>
                  <TableHead>Target Domain</TableHead>
                  <TableHead>Step</TableHead>
                  <TableHead>State</TableHead>
                  <TableHead>Updated</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((job) => (
                  <TableRow key={job.id}>
                    <TableCell className="font-medium capitalize text-sm">
                      {job.jobType.replace(/_/g, " ")}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {job.domainFqdn ?? "Workspace"}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {job.currentStep}
                    </TableCell>
                    <TableCell>
                      <StatusBadge
                        tone={statusToneFromValue(job.state)}
                        label={job.state.replace(/_/g, " ")}
                      />
                    </TableCell>
                    <TableCell className="text-xs tabular-nums text-muted-foreground">
                      {formatDateTime(job.updatedAt)}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void inspectJob(job.id)}
                      >
                        Inspect Job
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>

          <div className="flex flex-col gap-3 md:hidden">
            {filtered.map((job) => (
              <Card
                key={job.id}
                className="border-border bg-card shadow-none min-w-0"
              >
                <CardHeader className="pb-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                    <CardTitle className="text-sm font-semibold capitalize">
                      {job.jobType.replace(/_/g, " ")}
                    </CardTitle>
                    <StatusBadge
                      tone={statusToneFromValue(job.state)}
                      label={job.state.replace(/_/g, " ")}
                    />
                  </div>
                  <CardDescription className="font-mono text-xs break-all">
                    {job.domainFqdn ?? "Workspace"} · {job.currentStep}
                  </CardDescription>
                </CardHeader>
                <CardFooter className="border-t border-border pt-3">
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full min-h-10"
                    onClick={() => void inspectJob(job.id)}
                  >
                    Inspect Job
                  </Button>
                </CardFooter>
              </Card>
            ))}
          </div>
        </>
      )}

      {/* Job Detail & Rollback Drawer */}
      <Sheet
        open={Boolean(selectedJob)}
        onOpenChange={(o) => {
          if (!o) setSelectedJob(null);
        }}
      >
        <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
          <SheetHeader className="border-b border-border pb-4 pr-8">
            <SheetTitle className="capitalize">
              {selectedJob?.jobType.replace(/_/g, " ") ?? "Automation Job"}
            </SheetTitle>
            <SheetDescription className="font-mono text-xs">
              {selectedJob?.domainFqdn ?? "Workspace"} · State:{" "}
              {selectedJob?.state.replace(/_/g, " ")}
            </SheetDescription>
          </SheetHeader>

          {loadingDetail || !selectedJob ? (
            <div className="p-6 flex items-center gap-2 text-xs text-muted-foreground">
              <Spinner className="size-4" />
              <span>Loading execution logs…</span>
            </div>
          ) : (
            <div className="flex flex-col gap-5 p-4 pt-3 sm:p-6">
              {selectedJob.errorMessage ? (
                <Alert variant="destructive">
                  <AlertTriangleIcon className="size-4" />
                  <AlertTitle>{selectedJob.errorCode ?? "Notice"}</AlertTitle>
                  <AlertDescription className="text-xs">
                    {selectedJob.errorMessage}
                  </AlertDescription>
                </Alert>
              ) : null}

              {/* Action Controls */}
              <div className="flex flex-wrap gap-2">
                {selectedJob.state === "awaiting_approval" &&
                canApproveNameservers ? (
                  <Button
                    type="button"
                    size="sm"
                    disabled={busyJobId === selectedJob.id}
                    onClick={() => void performAction(selectedJob, "approve")}
                  >
                    Approve & Apply Changes
                  </Button>
                ) : null}
                {["failed", "propagating", "verifying", "requires_manual_action"].includes(
                  selectedJob.state,
                ) && canRunAutomation ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busyJobId === selectedJob.id}
                    onClick={() => void performAction(selectedJob, "retry")}
                  >
                    Retry / Re-verify
                  </Button>
                ) : null}
                {[
                  "pending",
                  "validating",
                  "awaiting_approval",
                  "propagating",
                  "requires_manual_action",
                  "failed",
                ].includes(selectedJob.state) && canRunAutomation ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busyJobId === selectedJob.id}
                    onClick={() => void performAction(selectedJob, "cancel")}
                  >
                    Cancel Job
                  </Button>
                ) : null}
              </div>

              {/* Rollback & Recovery Runbook */}
              {runbook ? (
                <Card className="border-border bg-muted/30 shadow-none">
                  <CardHeader className="pb-2">
                    <CardTitle className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      <RotateCcwIcon className="size-3.5" aria-hidden="true" />
                      Rollback & Recovery Runbook
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-2 text-xs">
                    <p className="text-foreground">{runbook.summary}</p>
                    <ol className="list-decimal pl-4 flex flex-col gap-1 text-muted-foreground">
                      {runbook.steps.map((s, idx) => (
                        <li key={idx}>{s}</li>
                      ))}
                    </ol>
                  </CardContent>
                </Card>
              ) : null}

              {/* Chronological Operation Timeline */}
              <div className="flex flex-col gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Execution Logs ({selectedJob.logs?.length ?? 0})
                </span>
                <ul className="flex flex-col gap-1.5">
                  {(selectedJob.logs ?? []).map((log) => (
                    <li
                      key={log.id}
                      className="flex items-start gap-2 rounded border border-border bg-card p-2.5 text-xs"
                    >
                      {log.status === "succeeded" ? (
                        <CheckCircle2Icon className="mt-0.5 size-3.5 shrink-0 text-[var(--status-success-fg)]" />
                      ) : log.status === "failed" ? (
                        <XCircleIcon className="mt-0.5 size-3.5 shrink-0 text-[var(--status-danger-fg)]" />
                      ) : (
                        <ClockIcon className="mt-0.5 size-3.5 shrink-0 text-[var(--status-warning-fg)]" />
                      )}
                      <div className="flex flex-col gap-0.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium text-foreground">
                            {log.stepName}
                          </span>
                          {log.provider ? (
                            <Badge variant="outline" className="text-[10px]">
                              {log.provider}
                            </Badge>
                          ) : null}
                        </div>
                        <span className="text-muted-foreground break-words">
                          {log.message}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
