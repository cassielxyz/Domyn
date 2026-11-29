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
          rx="8.5"
          className="fill-foreground"
        />
        <path
          d="M11.2 12.6C13.5 9.5 17.5 8.1 21.4 9.2"
          strokeWidth="1.7"
          strokeLinecap="round"
          className="stroke-muted-foreground"
        />
        <path
          d="M18.25 7.75V20.1C18.25 22.65 16.18 24.5 13.6 24.5C11.02 24.5 9 22.55 9 19.95C9 17.35 11.02 15.45 13.6 15.45C15.32 15.45 16.82 16.25 17.65 17.5"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="stroke-background"
        />
        <circle cx="23.25" cy="9.25" r="2.7" className="fill-primary" />
      </svg>
      {showWordmark ? (
        <span className={cn(textClass, "text-foreground")}>dymn</span>
      ) : null}
    </span>
  );
}
