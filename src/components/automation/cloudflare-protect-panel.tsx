"use client";

import * as React from "react";
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  ClockIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  XCircleIcon,
} from "lucide-react";
import { toast } from "sonner";
import type { AutomationJobDto } from "@/lib/automation/engine";
import type { CloudflareProposedPlan } from "@/lib/automation/workflows/cloudflare-protect";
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
import { Spinner } from "@/components/ui/spinner";

export function CloudflareProtectPanel({
  domainId,
  domainFqdn,
  cloudflareStatus,
  initialActiveJobId,
  canRunAutomation,
  canApproveNameservers,
  onUpdated,
}: {
  domainId: string;
  domainFqdn: string;
  cloudflareStatus: string;
  initialActiveJobId: string | null;
  canRunAutomation: boolean;
  canApproveNameservers: boolean;
  onUpdated: () => void;
}) {
  const [job, setJob] = React.useState<AutomationJobDto | null>(null);
  const [isLoadingJob, setIsLoadingJob] = React.useState(Boolean(initialActiveJobId));
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [confirmDnssec, setConfirmDnssec] = React.useState(false);

  const loadJob = React.useCallback(async (jobId: string) => {
    try {
      const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`);
      if (!res.ok) return;
      const data = (await res.json()) as { job?: AutomationJobDto };
      if (data.job) setJob(data.job);
    } finally {
      setIsLoadingJob(false);
    }
  }, []);

  React.useEffect(() => {
    if (!initialActiveJobId) return;
    void loadJob(initialActiveJobId);
  }, [initialActiveJobId, loadJob]);

  async function handleStartProtect() {
    setIsSubmitting(true);
    try {
      const res = await fetch(
        `/api/domains/${encodeURIComponent(domainId)}/protect-cloudflare`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ preferredSslMode: "full" }),
        },
      );
      const data = (await res.json().catch(() => ({}))) as {
        job?: AutomationJobDto;
        error?: string;
      };
      if (!res.ok || !data.job) {
        toast.error(data.error ?? "Failed to start Cloudflare protection.");
        return;
      }
      setJob(data.job);
      setConfirmDnssec(false);
      onUpdated();

      if (data.job.state === "awaiting_approval") {
        toast.info(
          "Proposed Cloudflare migration plan ready for your explicit approval.",
        );
      } else if (data.job.state === "completed") {
        toast.success(`${domainFqdn} verified protected on Cloudflare.`);
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleApprove() {
    if (!job) return;
    const plan = job.proposedPlan as unknown as CloudflareProposedPlan | null;
    if (plan?.dnssecDetected && !confirmDnssec) {
      toast.error("Acknowledge the DNSSEC safety requirement before approving.");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch(`/api/jobs/${encodeURIComponent(job.id)}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          approved: true,
          confirmDnssecHandled: confirmDnssec || undefined,
          removeDnssecViaApi:
            Boolean(plan?.dnssecDetected && plan?.registrarSupportsDnssecApi && confirmDnssec) ||
            undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        job?: AutomationJobDto;
        error?: string;
      };
      if (!res.ok || !data.job) {
        toast.error(data.error ?? "Approval failed.");
        return;
      }
      setJob(data.job);
      onUpdated();
      if (data.job.state === "completed") {
        toast.success(`Cloudflare protection is active on ${domainFqdn}.`);
      } else if (data.job.state === "requires_manual_action") {
        toast.warning("Manual nameserver update instructions generated.");
      } else {
        toast.info(`Job state: ${data.job.state.replace(/_/g, " ")}`);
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
        toast.error(data.error ?? "Re-verification failed.");
        return;
      }
      setJob(data.job);
      onUpdated();
      if (data.job.state === "completed") {
        toast.success(`Verified ${domainFqdn} active on Cloudflare.`);
      } else {
        toast.info("Propagation check updated.");
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleCancel() {
    if (!job) return;
    setIsSubmitting(true);
    try {
      const res = await fetch(`/api/jobs/${encodeURIComponent(job.id)}/cancel`, {
        method: "POST",
      });
      const data = (await res.json().catch(() => ({}))) as {
        job?: AutomationJobDto;
        error?: string;
      };
      if (!res.ok || !data.job) {
        toast.error(data.error ?? "Cancellation failed.");
        return;
      }
      setJob(data.job);
      onUpdated();
      toast.success("Automation job safely cancelled.");
    } finally {
      setIsSubmitting(false);
    }
  }

  const plan = job?.proposedPlan as unknown as CloudflareProposedPlan | null;
  const manual = job?.manualInstructions as {
    reason?: string;
    targetNameservers?: string[];
    steps?: string[];
  } | null;

  return (
    <Card className="border-border bg-card shadow-none">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
          <div className="flex flex-col gap-0.5 min-w-0">
            <CardTitle className="flex items-center gap-2 text-sm font-medium">
              <ShieldCheckIcon className="size-4 shrink-0" aria-hidden="true" />
              <span>Autonomous Cloudflare Protection</span>
            </CardTitle>
            <CardDescription className="text-xs">
              Safe zone creation, MX/SPF/DKIM preservation, DNSSEC safety check, and SSL/TLS verification.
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
        {isLoadingJob ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Spinner className="size-3.5" />
            <span>Loading automation state…</span>
          </div>
        ) : !job || job.state === "cancelled" || job.state === "failed" ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-muted-foreground leading-relaxed">
              {cloudflareStatus === "active"
                ? "Cloudflare zone is active. Re-run protection verification to audit DNS preservation and Universal SSL."
                : "Inspect existing DNS records, preserve email & verification TXT entries, and prepare nameserver cutover."}
            </p>
            {canRunAutomation ? (
              <Button
                type="button"
                size="sm"
                className="shrink-0"
                disabled={isSubmitting}
                onClick={() => void handleStartProtect()}
              >
                {isSubmitting ? (
                  <>
                    <Spinner className="size-3.5" />
                    <span>Inspecting…</span>
                  </>
                ) : cloudflareStatus === "active" ? (
                  "Re-verify Cloudflare"
                ) : (
                  "Protect with Cloudflare"
                )}
              </Button>
            ) : null}
          </div>
        ) : null}

        {/* Explicit Approval Gate View */}
        {job?.state === "awaiting_approval" && plan ? (
          <div className="flex flex-col gap-3 rounded-md border border-border bg-muted/30 p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-foreground">
                Explicit Approval Required Before Nameserver Cutover
              </span>
              <Badge variant="outline" className="font-normal">
                {plan.preservedCriticalRecords.length} email/verify records preserved
              </Badge>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="rounded border border-border bg-card p-2">
                <span className="block text-[11px] text-muted-foreground">
                  Current Nameservers
                </span>
                <span className="mt-1 block font-mono break-all text-foreground">
                  {plan.currentNameservers.join(", ") || "None recorded"}
                </span>
              </div>
              <div className="rounded border border-border bg-card p-2">
                <span className="block text-[11px] text-muted-foreground">
                  Target Cloudflare Nameservers
                </span>
                <span className="mt-1 block font-mono break-all text-primary">
                  {plan.targetNameservers.join(", ")}
                </span>
              </div>
            </div>

            {plan.preservedCriticalRecords.length > 0 ? (
              <div className="rounded border border-border bg-card p-2">
                <span className="font-medium text-foreground">
                  Protected Email & Verification Records (Never Proxied):
                </span>
                <ul className="mt-1 flex flex-col gap-0.5 font-mono text-[11px] text-muted-foreground">
                  {plan.preservedCriticalRecords.slice(0, 5).map((r, idx) => (
                    <li key={`${r.type}-${r.name}-${idx}`} className="break-all">
                      {r.type} {r.name} → {r.content}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {plan.dnssecDetected ? (
              <Alert variant="destructive">
                <AlertTriangleIcon className="size-4" />
                <AlertTitle>Active DNSSEC Dependency Detected</AlertTitle>
                <AlertDescription className="flex flex-col gap-2 text-xs">
                  <p>{plan.dnssecGuidance}</p>
                  <label className="flex items-start gap-2 cursor-pointer font-medium text-foreground">
                    <Checkbox
                      checked={confirmDnssec}
                      onCheckedChange={(v) => setConfirmDnssec(v === true)}
                      aria-label="Confirm DNSSEC handling"
                    />
                    <span>
                      {plan.registrarSupportsDnssecApi
                        ? `Authorize Domyn to remove ${plan.dnssecKeys.length} DS key(s) via ${plan.registrarProvider} API before switching nameservers.`
                        : `I confirm DNSSEC DS records have been disabled at ${plan.registrarProvider}.`}
                    </span>
                  </label>
                </AlertDescription>
              </Alert>
            ) : null}

            <p className="text-[11px] text-muted-foreground">
              Rollback plan: {plan.rollbackSummary}
            </p>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {canApproveNameservers ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={
                    isSubmitting || (plan.dnssecDetected && !confirmDnssec)
                  }
                  onClick={() => void handleApprove()}
                >
                  {isSubmitting ? (
                    <>
                      <Spinner className="size-3.5" />
                      <span>Applying…</span>
                    </>
                  ) : (
                    <span>Approve & Apply Nameservers</span>
                  )}
                </Button>
              ) : null}
              {canRunAutomation ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isSubmitting}
                  onClick={() => void handleCancel()}
                >
                  Cancel
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* Manual Action / Propagation View */}
        {(job?.state === "requires_manual_action" ||
          job?.state === "propagating" ||
          job?.state === "verifying") &&
        manual ? (
          <Alert>
            <AlertTriangleIcon className="size-4" />
            <AlertTitle>
              {job.state === "requires_manual_action"
                ? "Manual Nameserver Action Required"
                : "Monitoring Propagation"}
            </AlertTitle>
            <AlertDescription className="flex flex-col gap-2 text-xs">
              {manual.reason ? <p>{manual.reason}</p> : null}
              {manual.targetNameservers && manual.targetNameservers.length > 0 ? (
                <p className="font-mono text-foreground break-all">
                  Required NS: {manual.targetNameservers.join(", ")}
                </p>
              ) : null}
              {manual.steps && manual.steps.length > 0 ? (
                <ol className="list-decimal pl-4 flex flex-col gap-0.5 text-muted-foreground">
                  {manual.steps.map((s, idx) => (
                    <li key={idx}>{s}</li>
                  ))}
                </ol>
              ) : null}
              {canRunAutomation ? (
                <div className="pt-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={isSubmitting}
                    onClick={() => void handleRetry()}
                  >
                    <RefreshCwIcon className="size-3.5" aria-hidden="true" />
                    <span>Re-verify Propagation</span>
                  </Button>
                </div>
              ) : null}
            </AlertDescription>
          </Alert>
        ) : null}

        {/* Step-by-Step Operation Timeline */}
        {job?.logs && job.logs.length > 0 ? (
          <div className="flex flex-col gap-1.5 border-t border-border pt-3">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              Operation Timeline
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
                  ) : log.status === "failed" ? (
                    <XCircleIcon
                      className="mt-0.5 size-3.5 shrink-0 text-[var(--status-danger-fg)]"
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
