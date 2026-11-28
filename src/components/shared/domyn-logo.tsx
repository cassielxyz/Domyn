import { cn } from "@/lib/utils";

export function DomynLogo({
  className,
  size = "md",
  showWordmark = true,
}: {
  className?: string;
  size?: "sm" | "md" | "lg";
  showWordmark?: boolean;
}) {
  const iconDimensions =
    size === "sm" ? "size-6" : size === "lg" ? "size-9" : "size-7";
  const textClass =
    size === "sm"
      ? "text-sm font-semibold tracking-tight"
      : size === "lg"
        ? "text-lg font-semibold tracking-tight"
        : "text-base font-semibold tracking-tight";

  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <svg
        viewBox="0 0 32 32"
        fill="none"
        aria-hidden="true"
        className={cn(iconDimensions, "shrink-0")}
      >
        <rect
          width="32"
          height="32"
          rx="8"
          className="fill-foreground"
        />
        <circle
          cx="16"
          cy="16"
          r="8.25"
          strokeWidth="1.75"
          className="stroke-background"
        />
        <ellipse
          cx="16"
          cy="16"
          rx="4"
          ry="8.25"
          strokeWidth="1.5"
          className="stroke-background"
        />
        <line
          x1="7.75"
          y1="16"
          x2="24.25"
          y2="16"
          strokeWidth="1.5"
          className="stroke-background"
        />
        <circle cx="22.5" cy="9.5" r="2.75" className="fill-primary" />
      </svg>
      {showWordmark ? (
        <span className={cn(textClass, "text-foreground")}>Domyn</span>
      ) : null}
    </span>
  );
}
