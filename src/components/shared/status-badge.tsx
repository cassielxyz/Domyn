import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export type StatusTone = "neutral" | "info" | "success" | "warning" | "danger";

const TONE_STYLES: Record<StatusTone, string> = {
  neutral: "border-border bg-muted text-muted-foreground",
  info: "border-[var(--status-info-border)] bg-[var(--status-info-bg)] text-[var(--status-info-fg)]",
  success:
    "border-[var(--status-success-border)] bg-[var(--status-success-bg)] text-[var(--status-success-fg)]",
  warning:
    "border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] text-[var(--status-warning-fg)]",
  danger:
    "border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]",
};

const DOT_STYLES: Record<StatusTone, string> = {
  neutral: "bg-muted-foreground",
  info: "bg-[var(--status-info-fg)]",
  success: "bg-[var(--status-success-fg)]",
  warning: "bg-[var(--status-warning-fg)]",
  danger: "bg-[var(--status-danger-fg)]",
};

export function StatusBadge({
  tone = "neutral",
  label,
  showDot = true,
  className,
}: {
  tone?: StatusTone;
  label: string;
  showDot?: boolean;
  className?: string;
}) {
  return (
    <Badge
      variant="outline"
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap",
        TONE_STYLES[tone],
        className,
      )}
    >
      {showDot ? (
        <span
          aria-hidden="true"
          className={cn("size-1.5 shrink-0 rounded-full", DOT_STYLES[tone])}
        />
      ) : null}
      <span>{label}</span>
    </Badge>
  );
}

export function statusToneFromValue(value: string): StatusTone {
  const normalized = value.toLowerCase();
  if (
    [
      "active",
      "connected",
      "verified",
      "protected",
      "completed",
      "succeeded",
      "success",
    ].includes(normalized)
  ) {
    return "success";
  }
  if (
    [
      "pending",
      "pending_ns",
      "awaiting_approval",
      "propagating",
      "expiring",
      "action_required",
      "requires_manual_action",
      "manual_required",
      "waiting",
    ].includes(normalized)
  ) {
    return "warning";
  }
  if (["configuring", "validating", "verifying", "running"].includes(normalized)) {
    return "info";
  }
  if (
    [
      "error",
      "failed",
      "degraded",
      "needs_reauth",
      "denied",
      "failure",
      "misconfigured",
    ].includes(normalized)
  ) {
    return "danger";
  }
  return "neutral";
}
