"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  ClockIcon,
  RefreshCwIcon,
  TriangleIcon,
} from "lucide-react";
import { toast } from "sonner";
import type { AutomationJobDto } from "@/lib/automation/engine";
import type { WorkspaceVercelProjectItem } from "@/lib/automation/workflows/vercel-attach";
import { StatusBadge, statusToneFromValue } from "@/components/shared/status-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";

export function VercelAttachPanel({
  domainId,
  domainFqdn,
  cloudflareStatus,
  existingMappingCount,
  initialJobId,
  canRunAutomation,
  onUpdated,
}: {
  domainId: string;
  domainFqdn: string;
  cloudflareStatus: string;
  existingMappingCount: number;
  initialJobId: string | null;
  canRunAutomation: boolean;
  onUpdated: () => void;
}) {
  const [projects, setProjects] = React.useState<WorkspaceVercelProjectItem[]>(
    [],
  );
  const [vercelConnected, setVercelConnected] = React.useState<boolean | null>(
    null,
  );
  const [selectedProjectId, setSelectedProjectId] = React.useState<string>("");
  const [includeWww, setIncludeWww] = React.useState(true);
  const [job, setJob] = React.useState<AutomationJobDto | null>(null);
  const [isLoading, setIsLoading] = React.useState(true);
  const [isSubmitting, setIsSubmitting] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [projRes, jobRes] = await Promise.all([
          fetch("/api/vercel/projects"),
          initialJobId
            ? fetch(`/api/jobs/${encodeURIComponent(initialJobId)}`)
            : Promise.resolve(null),
        ]);
        if (cancelled) return;
        if (projRes.ok) {
          const data = (await projRes.json()) as {
            connected: boolean;
            projects: WorkspaceVercelProjectItem[];
          };
          setVercelConnected(data.connected);
          setProjects(data.projects);
          if (data.projects[0]) {
            setSelectedProjectId((prev) => prev || data.projects[0]!.id);
          }
        }
        if (jobRes && jobRes.ok) {
          const jData = (await jobRes.json()) as { job?: AutomationJobDto };
          if (jData.job) setJob(jData.job);
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [initialJobId]);

  async function handleAttachVercel() {
    if (!selectedProjectId) {
      toast.error("Select a target Vercel project first.");
      return;
    }
    setIsSubmitting(true);
    try {
      const res = await fetch(
        `/api/domains/${encodeURIComponent(domainId)}/attach-vercel`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            vercelProjectId: selectedProjectId,
            includeWwwRedirect: includeWww,
            apexAsCanonical: true,
          }),
        },
      );
      const data = (await res.json().catch(() => ({}))) as {
        job?: AutomationJobDto;
        error?: string;
      };
      if (!res.ok || !data.job) {
        toast.error(data.error ?? "Vercel attachment failed.");
        return;
      }
      setJob(data.job);
      onUpdated();

      if (data.job.state === "completed") {
        toast.success(`${domainFqdn} connected and verified on Vercel.`);
      } else if (data.job.state === "requires_manual_action") {
        toast.warning("Manual DNS configuration needed to verify Vercel domain.");
      } else {
        toast.info(`Vercel workflow state: ${data.job.state}`);
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleRetry() {
    if (!job) return;
    setIsSubmitting(true);
    try {
      const res = await fetch(`/api/jobs/${encodeURIComponent(job.id)}/retry`, {
        method: "POST",
      });
      const data = (await res.json().catch(() => ({}))) as {
        job?: AutomationJobDto;
        error?: string;
      };
      if (!res.ok || !data.job) {
        toast.error(data.error ?? "Verification retry failed.");
        return;
      }
      setJob(data.job);
      onUpdated();
      if (data.job.state === "completed") {
        toast.success(`${domainFqdn} verified active on Vercel.`);
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  const manual = job?.manualInstructions as {
    reason?: string;
    steps?: string[];
  } | null;

  return (
    <Card className="border-border bg-card shadow-none">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
          <div className="flex flex-col gap-0.5 min-w-0">
            <CardTitle className="flex items-center gap-2 text-sm font-medium">
              <TriangleIcon className="size-4 shrink-0" aria-hidden="true" />
              <span>Vercel Project Deployment & DNS</span>
            </CardTitle>
            <CardDescription className="text-xs">
              Attach domain using dynamic targets from Vercel /v6/domains/config and verify SSL provisioning.
            </CardDescription>
          </div>
          {job ? (
            <StatusBadge
              tone={statusToneFromValue(job.state)}
              label={job.state.replace(/_/g, " ")}
            />
          ) : null}
        </div>
      </CardHeader>

      <CardContent className="flex flex-col gap-3">
        {isLoading ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Spinner className="size-3.5" />
            <span>Loading Vercel projects…</span>
          </div>
        ) : !vercelConnected ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>Connect your Vercel account to select teams and projects.</span>
            <Button asChild variant="outline" size="sm">
              <Link href="/providers">Connect Vercel</Link>
            </Button>
          </div>
        ) : projects.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            No Vercel projects discovered for this workspace yet.
          </p>
        ) : (
          <>
            <FieldGroup className="gap-3">
              <Field>
                <FieldLabel htmlFor="vercel-project-select">
                  Target Vercel Project
                </FieldLabel>
                <Select
                  value={selectedProjectId}
                  onValueChange={setSelectedProjectId}
                  disabled={!canRunAutomation || isSubmitting}
                >
                  <SelectTrigger id="vercel-project-select" className="w-full">
                    <SelectValue placeholder="Choose a Vercel project…" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {projects.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.name}
                          {p.teamName ? ` (${p.teamName})` : " (Personal)"}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>

              <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
                <Checkbox
                  checked={includeWww}
                  onCheckedChange={(v) => setIncludeWww(v === true)}
                  disabled={!canRunAutomation || isSubmitting}
                />
                <span>
                  Also configure <span className="font-mono">www.{domainFqdn}</span>{" "}
                  308 redirect to apex
                </span>
              </label>
            </FieldGroup>

            {cloudflareStatus !== "active" ? (
              <p className="text-[11px] text-muted-foreground">
                Note: Cloudflare protection is not active yet. Domyn will attach the domain and display manual DNS targets unless Cloudflare Protect completes first.
              </p>
            ) : null}

            {canRunAutomation ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  disabled={isSubmitting || !selectedProjectId}
                  onClick={() => void handleAttachVercel()}
                >
                  {isSubmitting ? (
                    <>
                      <Spinner className="size-3.5" />
                      <span>Configuring Vercel…</span>
                    </>
                  ) : existingMappingCount > 0 ? (
                    "Re-verify / Update Vercel Routing"
                  ) : (
                    "Connect to Vercel Project"
                  )}
                </Button>
              </div>
            ) : null}
          </>
        )}

        {job?.state === "requires_manual_action" && manual ? (
          <Alert>
            <AlertTriangleIcon className="size-4" />
            <AlertTitle>Manual Vercel DNS Setup Needed</AlertTitle>
            <AlertDescription className="flex flex-col gap-2 text-xs">
              {manual.reason ? <p>{manual.reason}</p> : null}
              {manual.steps ? (
                <ol className="list-decimal pl-4 flex flex-col gap-0.5 text-muted-foreground">
                  {manual.steps.map((s, idx) => (
                    <li key={idx} className="font-mono">
                      {s}
                    </li>
                  ))}
                </ol>
              ) : null}
              {canRunAutomation ? (
                <div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={isSubmitting}
                    onClick={() => void handleRetry()}
                  >
                    <RefreshCwIcon className="size-3.5" aria-hidden="true" />
                    <span>Re-verify Vercel Config</span>
                  </Button>
                </div>
              ) : null}
            </AlertDescription>
          </Alert>
        ) : null}

        {job?.logs && job.logs.length > 0 ? (
          <div className="flex flex-col gap-1.5 border-t border-border pt-3">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              Vercel Workflow Steps
            </span>
            <ul className="flex flex-col gap-1.5">
              {job.logs.map((log) => (
                <li
                  key={log.id}
                  className="flex items-start gap-2 rounded border border-border/70 bg-background px-2.5 py-1.5 text-xs"
                >
                  {log.status === "succeeded" ? (
                    <CheckCircle2Icon
                      className="mt-0.5 size-3.5 shrink-0 text-[var(--status-success-fg)]"
                      aria-hidden="true"
                    />
                  ) : (
                    <ClockIcon
                      className="mt-0.5 size-3.5 shrink-0 text-[var(--status-warning-fg)]"
                      aria-hidden="true"
                    />
                  )}
                  <div className="flex flex-col gap-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-foreground">
                        {log.stepName}
                      </span>
                      {log.provider ? (
                        <Badge variant="outline" className="text-[10px] px-1.5 py-0">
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
        ) : null}
      </CardContent>
    </Card>
  );
}
