"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRightIcon,
  CheckCircle2Icon,
  ExternalLinkIcon,
  KeyRoundIcon,
  LockIcon,
  LogInIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { toast } from "sonner";
import type { ProviderType } from "@/db/schema";
import type { SanitizedProviderConnection } from "@/lib/providers/connections";
import {
  isRequiredProvider,
  PROVIDER_CATALOG,
  PROVIDER_ORDER,
  REQUIRED_PROVIDERS,
} from "@/lib/providers/metadata";
import { DomynLogo } from "@/components/shared/domyn-logo";
import { StatusBadge } from "@/components/shared/status-badge";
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
  Field,
  FieldDescription,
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
import { cn } from "@/lib/utils";

interface PlatformGuideSpec {
  loginButtonLabel: string;
  oauthButtonLabel?: string;
  loginUrl: string;
  loginNote: string;
  supportsOAuthApi: boolean;
  keyPortalUrl: string;
  keyPortalLabel: string;
  summary: string;
  steps: string[];
}

const PLATFORM_GUIDES: Record<ProviderType, PlatformGuideSpec> = {
  godaddy: {
    loginButtonLabel: "Sign in to GoDaddy (Account / Google SSO)",
    loginUrl: "https://sso.godaddy.com/?app=developer",
    supportsOAuthApi: false,
    loginNote:
      "GoDaddy does not provide a public 3rd-party OAuth API. Sign in directly on GoDaddy (Google SSO / 2FA) in the opened tab, then copy your API Key/Token back here.",
    keyPortalUrl: "https://developer.godaddy.com/keys",
    keyPortalLabel: "Open GoDaddy API Keys Console",
    summary: "Required: Grants domain inventory sync and explicit nameserver/DNS updates.",
    steps: [
      "Open the GoDaddy API Keys Console using the direct link below.",
      "Click Create New API Key, select Production, and copy your Token or Key/Secret.",
      "Paste the credentials below and click Verify & Connect GoDaddy.",
    ],
  },
  cloudflare: {
    loginButtonLabel: "Sign in to Cloudflare (Email / Google / Apple SSO)",
    oauthButtonLabel: "Sign in with Cloudflare (One-Click OAuth)",
    loginUrl: "https://dash.cloudflare.com/login",
    supportsOAuthApi: true,
    loginNote:
      "Sign in directly on Cloudflare (Email, Google SSO, or Apple SSO), then create a least-privilege Scoped API Token (or configure CLOUDFLARE_OAUTH_CLIENT_ID for zero-key OAuth).",
    keyPortalUrl: "https://dash.cloudflare.com/profile/api-tokens",
    keyPortalLabel: "Open Cloudflare API Tokens Dashboard",
    summary: "Required: Powers autonomous zone protection, DNS preservation, and Universal SSL.",
    steps: [
      "Open My Profile → API Tokens in the Cloudflare dashboard.",
      "Create a Custom Token with Zone:Read/Edit, DNS:Read/Edit, Zone Settings:Edit, and SSL:Read.",
      "Paste the Scoped API Token below (Account ID is optional and auto-discovered).",
    ],
  },
  vercel: {
    loginButtonLabel: "Sign in to Vercel (Google / GitHub / Email SSO)",
    oauthButtonLabel: "Sign in with Vercel (One-Click OAuth)",
    loginUrl: "https://vercel.com/login",
    supportsOAuthApi: true,
    loginNote:
      "Sign in directly on Vercel (Google, GitHub, GitLab, or Email), then generate an Access Token (or configure VERCEL_OAUTH_CLIENT_ID for zero-key OAuth).",
    keyPortalUrl: "https://vercel.com/account/tokens",
    keyPortalLabel: "Open Vercel Account Tokens Page",
    summary: "Required: Unlocks team & project listing, domain binding, and dynamic DNS verification.",
    steps: [
      "Open Vercel Account Settings → Tokens using the link below.",
      "Create a token scoped to your personal account or target Vercel team.",
      "Paste the Access Token below and continue.",
    ],
  },
  namecheap: {
    loginButtonLabel: "Sign in to Namecheap Account",
    loginUrl: "https://www.namecheap.com/myaccount/login/",
    supportsOAuthApi: false,
    loginNote:
      "Namecheap does not offer public OAuth and enforces API eligibility ($50+ balance, 20+ domains, or $50+ 2-year spend). If ineligible, skip this optional step and add domains manually inside Domains.",
    keyPortalUrl: "https://ap.www.namecheap.com/settings/tools/apiaccess/",
    keyPortalLabel: "Open Namecheap API Access Settings",
    summary: "Optional: Syncs Namecheap domains automatically if your account meets API Access criteria.",
    steps: [
      "Open Namecheap Profile → Tools → API Access (requires $50+ balance/spend or 20+ domains).",
      "Toggle API Access ON and add your server public IPv4 to Whitelisted IPs.",
      "Paste ApiUser, ApiKey, and Whitelisted ClientIp below — or skip if your account does not qualify.",
    ],
  },
  namecom: {
    loginButtonLabel: "Sign in to Name.com (Account / Google SSO)",
    loginUrl: "https://www.name.com/account/login",
    supportsOAuthApi: false,
    loginNote:
      "Name.com does not provide public 3rd-party OAuth. Sign in directly on Name.com and create a Core API Token, or skip this optional step and add Name.com domains manually.",
    keyPortalUrl: "https://www.name.com/account/settings/security/api-tokens",
    keyPortalLabel: "Open Name.com API Tokens Page",
    summary: "Optional: Authorizes Name.com Core API v1 domains, DNS, and automated DNSSEC DS cleanup.",
    steps: [
      "Open Name.com Account Settings → Security → API Tokens.",
      "Create a new API Token and copy both your Account Username and Token.",
      "Enter Username and API Token below — or skip if you do not manage domains on Name.com.",
    ],
  },
};

export function ProviderOnboardingWizard({
  initialConnections,
  egressIpv4Hint,
  canManage,
  oauthConfiguredProviders = { vercel: false, cloudflare: false },
  fullScreen = true,
  onFinished,
}: {
  initialConnections: SanitizedProviderConnection[];
  egressIpv4Hint: string | null;
  canManage: boolean;
  oauthConfiguredProviders?: { vercel: boolean; cloudflare: boolean };
  fullScreen?: boolean;
  onFinished?: () => void;
}) {
  const router = useRouter();
  const [connections, setConnections] = React.useState(initialConnections);

  const firstUnconnectedIdx = PROVIDER_ORDER.findIndex(
    (p) =>
      !initialConnections.some(
        (c) => c.provider === p && c.status !== "disconnected",
      ),
  );
  const [stepIndex, setStepIndex] = React.useState(
    firstUnconnectedIdx === -1 ? PROVIDER_ORDER.length - 1 : firstUnconnectedIdx,
  );
  const [authOption, setAuthOption] = React.useState<"direct_login" | "api_key">(
    "api_key",
  );
  const [openedPortalNotice, setOpenedPortalNotice] = React.useState(false);

  const currentProvider = PROVIDER_ORDER[stepIndex]!;
  const spec = PROVIDER_CATALOG[currentProvider];
  const guide = PLATFORM_GUIDES[currentProvider];
  const existingConn = connections.find(
    (c) => c.provider === currentProvider && c.status !== "disconnected",
  );

  const [label, setLabel] = React.useState(`${spec.displayName} Account`);
  const [environment, setEnvironment] = React.useState<"production" | "sandbox">(
    "production",
  );

  // Credential fields
  const [gdAuthMethod, setGdAuthMethod] = React.useState<"pat" | "sso_key">("pat");
  const [gdToken, setGdToken] = React.useState("");
  const [gdApiKey, setGdApiKey] = React.useState("");
  const [gdApiSecret, setGdApiSecret] = React.useState("");

  const [ncApiUser, setNcApiUser] = React.useState("");
  const [ncApiKey, setNcApiKey] = React.useState("");
  const [ncUserName, setNcUserName] = React.useState("");
  const [ncClientIp, setNcClientIp] = React.useState(
    egressIpv4Hint ?? "203.0.113.10",
  );

  const [nmUsername, setNmUsername] = React.useState("");
  const [nmToken, setNmToken] = React.useState("");

  const [cfToken, setCfToken] = React.useState("");
  const [cfAccountId, setCfAccountId] = React.useState("");

  const [vcAuthMethod, setVcAuthMethod] = React.useState<"pat" | "oauth">("pat");
  const [vcToken, setVcToken] = React.useState("");
  const [vcTeamId, setVcTeamId] = React.useState("");

  const [isConnecting, setIsConnecting] = React.useState(false);
  const [isCompleting, setIsCompleting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const credentialInputRef = React.useRef<HTMLInputElement | null>(null);

  function switchToStep(nextIdx: number) {
    const nextProvider = PROVIDER_ORDER[nextIdx]!;
    setStepIndex(nextIdx);
    setLabel(`${PROVIDER_CATALOG[nextProvider].displayName} Account`);
    setEnvironment("production");
    setErrorMsg(null);
    setOpenedPortalNotice(false);
  }

  function buildPayload(): Record<string, unknown> {
    switch (currentProvider) {
      case "godaddy":
        return {
          provider: "godaddy",
          label: label.trim(),
          environment,
          authMethod: gdAuthMethod,
          accessToken: gdToken.trim() || undefined,
          apiKey: gdApiKey.trim() || undefined,
          apiSecret: gdApiSecret.trim() || undefined,
        };
      case "namecheap":
        return {
          provider: "namecheap",
          label: label.trim(),
          environment,
          apiUser: ncApiUser.trim(),
          apiKey: ncApiKey.trim(),
          userName: ncUserName.trim() || ncApiUser.trim(),
          clientIp: ncClientIp.trim(),
        };
      case "namecom":
        return {
          provider: "namecom",
          label: label.trim(),
          environment,
          username: nmUsername.trim(),
          apiToken: nmToken.trim(),
        };
      case "cloudflare":
        return {
          provider: "cloudflare",
          label: label.trim(),
          apiToken: cfToken.trim(),
          accountId: cfAccountId.trim() || undefined,
        };
      case "vercel":
        return {
          provider: "vercel",
          label: label.trim(),
          authMethod: vcAuthMethod,
          accessToken: vcToken.trim(),
          defaultTeamId: vcTeamId.trim() || undefined,
        };
    }
  }

  function handleDirectLoginClick() {
    setAuthOption("direct_login");
    const isOAuthReady =
      (currentProvider === "vercel" && oauthConfiguredProviders.vercel) ||
      (currentProvider === "cloudflare" && oauthConfiguredProviders.cloudflare);

    if (isOAuthReady) {
      window.location.assign(
        `${window.location.origin}/api/providers/oauth/${currentProvider}/start?returnTo=/`,
      );
      return;
    }

    setOpenedPortalNotice(true);
    window.open(guide.loginUrl, "_blank", "noopener,noreferrer");
    window.setTimeout(() => {
      credentialInputRef.current?.focus();
    }, 150);
  }

  function handleApiGuideClick() {
    setAuthOption("api_key");
    setOpenedPortalNotice(false);
    window.setTimeout(() => {
      credentialInputRef.current?.focus();
    }, 100);
  }

  async function finalizeOnboarding(nextConns = connections) {
    setIsCompleting(true);
    try {
      const missingReq = REQUIRED_PROVIDERS.filter(
        (p) => !nextConns.some((c) => c.provider === p && c.status !== "disconnected"),
      );
      if (missingReq.length > 0) {
        setErrorMsg(
          `Connect GoDaddy, Cloudflare, and Vercel first. Remaining required: ${missingReq.join(", ")}.`,
        );
        return;
      }

      const res = await fetch("/api/onboarding/complete", {
        method: "POST",
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        synced?: { discoveredDomains?: number };
      };
      if (!res.ok) {
        setErrorMsg(
          data.error ?? "Connect all required platforms (GoDaddy, Cloudflare, Vercel) before continuing.",
        );
        return;
      }
      toast.success(
        `Setup complete. Discovered ${data.synced?.discoveredDomains ?? 0} domain(s).`,
        { id: "onboarding-step", duration: 2500 },
      );
      if (onFinished) {
        onFinished();
      } else {
        router.push("/domains");
        router.refresh();
      }
    } finally {
      setIsCompleting(false);
    }
  }

  async function handleConnectStep(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setIsConnecting(true);
    try {
      const res = await fetch("/api/providers/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildPayload()),
      });
      const data = (await res.json().catch(() => ({}))) as {
        connection?: SanitizedProviderConnection;
        error?: string;
      };
      if (!res.ok || !data.connection) {
        setErrorMsg(data.error ?? `Failed to verify ${spec.displayName}.`);
        return;
      }

      const nextConnections = [
        ...connections.filter((c) => c.provider !== currentProvider),
        data.connection,
      ];
      setConnections(nextConnections);
      toast.success(`${spec.displayName} account connected securely.`, {
        id: "onboarding-step",
        duration: 2500,
      });

      // Advance through required steps sequentially, then optional steps or finish
      const nextRequiredUnconnected = REQUIRED_PROVIDERS.findIndex(
        (p) =>
          !nextConnections.some(
            (c) => c.provider === p && c.status !== "disconnected",
          ),
      );
      if (nextRequiredUnconnected !== -1) {
        switchToStep(nextRequiredUnconnected);
        return;
      }

      if (stepIndex < PROVIDER_ORDER.length - 1) {
        switchToStep(stepIndex + 1);
      } else {
        await finalizeOnboarding(nextConnections);
      }
    } finally {
      setIsConnecting(false);
    }
  }

  const connectedSet = new Set(
    connections
      .filter((c) => c.status !== "disconnected")
      .map((c) => c.provider),
  );
  const completedCount = connectedSet.size;
  const requiredConnectedCount = REQUIRED_PROVIDERS.filter((p) =>
    connectedSet.has(p),
  ).length;
  const allRequiredConnected =
    requiredConnectedCount === REQUIRED_PROVIDERS.length;
  const progressPercent = Math.round(
    (requiredConnectedCount / REQUIRED_PROVIDERS.length) * 100,
  );
  const currentIsRequired = isRequiredProvider(currentProvider);
  const currentOAuthReady =
    (currentProvider === "vercel" && oauthConfiguredProviders.vercel) ||
    (currentProvider === "cloudflare" && oauthConfiguredProviders.cloudflare);

  return (
    <div
      className={cn(
        "flex w-full flex-col gap-6",
        fullScreen && "mx-auto max-w-4xl px-4 py-8 sm:px-6 lg:py-10",
      )}
    >
      {/* Clean Standalone Brand Header when Full-Screen Onboarding */}
      {fullScreen ? (
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
          <div className="flex flex-col gap-1">
            <DomynLogo size="lg" />
            <p className="text-xs text-muted-foreground">
              One Dashboard. Every Domain. Fully Automated.
            </p>
          </div>
          <Badge variant="outline" className="font-mono text-xs tabular-nums">
            {requiredConnectedCount} / {REQUIRED_PROVIDERS.length} Required ·{" "}
            {completedCount} / {PROVIDER_ORDER.length} Total
          </Badge>
        </header>
      ) : null}

      {/* Overall Setup Progress */}
      <div className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-col gap-0.5">
            <div className="flex items-center gap-2">
              <Badge
                variant="outline"
                className="font-mono text-[11px] tabular-nums"
              >
                Step {stepIndex + 1} of {PROVIDER_ORDER.length}
              </Badge>
              <h1 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
                Connect Your Platform Accounts
              </h1>
            </div>
            <p className="text-sm text-muted-foreground">
              Connect GoDaddy, Cloudflare, and Vercel (required), then optionally connect Namecheap or Name.com if your account has API access.
            </p>
          </div>
          <span className="font-mono text-xs font-medium text-foreground tabular-nums">
            {progressPercent}% required complete
          </span>
        </div>

        <div
          role="progressbar"
          aria-valuenow={progressPercent}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Platform onboarding progress"
          className="h-2 w-full overflow-hidden rounded-full bg-muted"
        >
          <div
            className="h-full bg-primary transition-[width] duration-300 ease-out"
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      </div>

      {/* Sequential 5-Step Progress Stepper (GoDaddy/Cloudflare/Vercel Required; Namecheap/Name.com Optional) */}
      <nav
        aria-label="Platform setup steps"
        className="grid grid-cols-2 gap-2 sm:grid-cols-5"
      >
        {PROVIDER_ORDER.map((prov, idx) => {
          const itemSpec = PROVIDER_CATALOG[prov];
          const itemRequired = isRequiredProvider(prov);
          const isConnected = connectedSet.has(prov);
          const isCurrent = idx === stepIndex;
          const prevConnected =
            idx === 0 ||
            (idx < REQUIRED_PROVIDERS.length
              ? connectedSet.has(PROVIDER_ORDER[idx - 1]!)
              : allRequiredConnected);
          const isUnlocked = isConnected || isCurrent || prevConnected;

          return (
            <button
              key={prov}
              type="button"
              disabled={!isUnlocked}
              onClick={() => {
                if (isUnlocked) switchToStep(idx);
              }}
              className={cn(
                "flex flex-col gap-1 rounded-lg border px-3 py-2.5 text-left transition-colors min-w-0",
                isCurrent
                  ? "border-primary bg-accent/60 text-foreground"
                  : isConnected
                    ? "border-[var(--status-success-border)] bg-[var(--status-success-bg)]/40 text-foreground"
                    : "border-border bg-card text-muted-foreground opacity-65",
              )}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="font-mono text-[11px] tabular-nums">
                  0{idx + 1} · {itemRequired ? "Req" : "Opt"}
                </span>
                {isConnected ? (
                  <CheckCircle2Icon
                    className="size-3.5 shrink-0 text-[var(--status-success-fg)]"
                    aria-hidden="true"
                  />
                ) : !isUnlocked ? (
                  <LockIcon
                    className="size-3 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                ) : null}
              </div>
              <span className="truncate text-xs font-medium text-foreground">
                {itemSpec.displayName}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Active Step Card */}
      <Card className="border-border bg-card shadow-none">
        <CardHeader className="border-b border-border pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base font-semibold">
                {spec.displayName} Account Login
              </CardTitle>
              <CardDescription className="text-xs">
                {guide.summary} Credentials stay encrypted on the server (AES-256-GCM) and persist across sessions.
              </CardDescription>
            </div>
            {existingConn ? (
              <StatusBadge
                tone="success"
                label={`Connected (${existingConn.maskedPreview})`}
              />
            ) : currentIsRequired ? (
              <StatusBadge tone="warning" label="Required" />
            ) : (
              <StatusBadge tone="neutral" label="Optional" />
            )}
          </div>

          {/* 2 Primary Connection Method Buttons */}
          <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <Button
              type="button"
              variant={authOption === "direct_login" ? "default" : "outline"}
              className="h-auto min-h-11 justify-start gap-2.5 px-3.5 py-2.5 text-left whitespace-normal"
              onClick={handleDirectLoginClick}
            >
              <LogInIcon className="size-4 shrink-0" aria-hidden="true" />
              <div className="flex flex-col items-start">
                <span className="text-xs font-semibold leading-tight">
                  {currentOAuthReady && guide.oauthButtonLabel
                    ? guide.oauthButtonLabel
                    : guide.loginButtonLabel}
                </span>
                <span className="text-[11px] opacity-80 font-normal">
                  {currentOAuthReady
                    ? "Direct OAuth 2.0 + PKCE login — no API key needed"
                    : guide.supportsOAuthApi
                      ? "Opens official sign-in portal (supports Google / GitHub SSO)"
                      : "No public 3rd-party OAuth API — opens official sign-in portal"}
                </span>
              </div>
            </Button>

            <Button
              type="button"
              variant={authOption === "api_key" ? "default" : "outline"}
              className="h-auto min-h-11 justify-start gap-2.5 px-3.5 py-2.5 text-left whitespace-normal"
              onClick={handleApiGuideClick}
            >
              <KeyRoundIcon className="size-4 shrink-0" aria-hidden="true" />
              <div className="flex flex-col items-start">
                <span className="text-xs font-semibold leading-tight">
                  Paste API Key &amp; Token (Step-by-Step)
                </span>
                <span className="text-[11px] opacity-80 font-normal">
                  Guided instructions with direct token creation link
                </span>
              </div>
            </Button>
          </div>
        </CardHeader>

        <form onSubmit={(e) => void handleConnectStep(e)} noValidate>
          <CardContent className="grid grid-cols-1 gap-6 pt-5 lg:grid-cols-12">
            {/* Step-by-Step Instructions Panel */}
            <div className="flex flex-col gap-3 lg:col-span-5">
              {currentProvider === "namecheap" ? (
                <Alert>
                  <ShieldCheckIcon className="size-4" />
                  <AlertTitle>Namecheap API Access Gate</AlertTitle>
                  <AlertDescription className="text-xs leading-relaxed">
                    Namecheap requires an account balance of $50+, 20+ domains, or $50+ spend in the last 2 years to enable API Access, and has no public OAuth login. You can skip this optional step below and add Namecheap domains manually in Domains → Add Domain.
                  </AlertDescription>
                </Alert>
              ) : null}

              {openedPortalNotice ? (
                <Alert>
                  <LogInIcon className="size-4" />
                  <AlertTitle>Complete Sign-In in Opened Tab</AlertTitle>
                  <AlertDescription className="text-xs leading-relaxed">
                    {guide.loginNote}
                  </AlertDescription>
                </Alert>
              ) : null}

              <div className="rounded-md border border-border bg-muted/30 p-3.5 text-xs">
                <span className="mb-2 block font-semibold text-foreground">
                  Step-by-Step Setup Instructions
                </span>
                <ol className="flex list-decimal flex-col gap-1.5 pl-4 text-muted-foreground">
                  {guide.steps.map((stepText, idx) => (
                    <li key={idx} className="leading-relaxed">
                      {stepText}
                    </li>
                  ))}
                </ol>
                <div className="mt-3">
                  <Button asChild variant="outline" size="sm" className="w-full">
                    <a
                      href={guide.keyPortalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <span>{guide.keyPortalLabel}</span>
                      <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
                    </a>
                  </Button>
                </div>
              </div>

              <div className="rounded-md border border-border bg-card p-3.5 text-xs">
                <div className="mb-2 flex items-center gap-1.5 font-medium text-foreground">
                  <ShieldCheckIcon
                    className="size-3.5 text-primary"
                    aria-hidden="true"
                  />
                  <span>Required Least-Privilege Scopes</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {spec.requiredScopesSummary.map((scope) => (
                    <Badge
                      key={scope}
                      variant="outline"
                      className="max-w-full whitespace-normal break-words text-left font-normal text-[11px]"
                    >
                      {scope}
                    </Badge>
                  ))}
                </div>
              </div>
            </div>

            {/* Credential Input Fields */}
            <div className="lg:col-span-7">
              <FieldGroup className="gap-4">
                <Field>
                  <FieldLabel htmlFor="onboard-label">Connection Label</FieldLabel>
                  <Input
                    id="onboard-label"
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    placeholder={`${spec.displayName} Account`}
                    required
                  />
                </Field>

                {spec.supportsSandbox ? (
                  <Field>
                    <FieldLabel htmlFor="onboard-env">Environment</FieldLabel>
                    <Select
                      value={environment}
                      onValueChange={(v) =>
                        setEnvironment(v as "production" | "sandbox")
                      }
                    >
                      <SelectTrigger id="onboard-env" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectItem value="production">Production</SelectItem>
                          <SelectItem value="sandbox">Sandbox / OTE</SelectItem>
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </Field>
                ) : null}

                {currentProvider === "godaddy" ? (
                  <>
                    <Field>
                      <FieldLabel htmlFor="onboard-gd-auth">
                        Authentication Method
                      </FieldLabel>
                      <Select
                        value={gdAuthMethod}
                        onValueChange={(v) =>
                          setGdAuthMethod(v as "pat" | "sso_key")
                        }
                      >
                        <SelectTrigger id="onboard-gd-auth" className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            <SelectItem value="pat">
                              Personal Access Token (Bearer)
                            </SelectItem>
                            <SelectItem value="sso_key">
                              API Key &amp; Secret (sso-key)
                            </SelectItem>
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </Field>
                    {gdAuthMethod === "pat" ? (
                      <Field>
                        <FieldLabel htmlFor="onboard-gd-pat">
                          Personal Access Token
                        </FieldLabel>
                        <Input
                          ref={credentialInputRef}
                          id="onboard-gd-pat"
                          type="password"
                          autoComplete="off"
                          value={gdToken}
                          onChange={(e) => setGdToken(e.target.value)}
                          placeholder="gd_pat_…"
                          required
                        />
                      </Field>
                    ) : (
                      <>
                        <Field>
                          <FieldLabel htmlFor="onboard-gd-key">API Key</FieldLabel>
                          <Input
                            ref={credentialInputRef}
                            id="onboard-gd-key"
                            autoComplete="off"
                            value={gdApiKey}
                            onChange={(e) => setGdApiKey(e.target.value)}
                            required
                          />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor="onboard-gd-secret">
                            API Secret
                          </FieldLabel>
                          <Input
                            id="onboard-gd-secret"
                            type="password"
                            autoComplete="off"
                            value={gdApiSecret}
                            onChange={(e) => setGdApiSecret(e.target.value)}
                            required
                          />
                        </Field>
                      </>
                    )}
                  </>
                ) : null}

                {currentProvider === "namecheap" ? (
                  <>
                    <Field>
                      <FieldLabel htmlFor="onboard-nc-user">ApiUser</FieldLabel>
                      <Input
                        ref={credentialInputRef}
                        id="onboard-nc-user"
                        autoComplete="off"
                        value={ncApiUser}
                        onChange={(e) => setNcApiUser(e.target.value)}
                        required
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="onboard-nc-key">ApiKey</FieldLabel>
                      <Input
                        id="onboard-nc-key"
                        type="password"
                        autoComplete="off"
                        value={ncApiKey}
                        onChange={(e) => setNcApiKey(e.target.value)}
                        required
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="onboard-nc-username">
                        Account UserName (optional)
                      </FieldLabel>
                      <Input
                        id="onboard-nc-username"
                        autoComplete="off"
                        value={ncUserName}
                        onChange={(e) => setNcUserName(e.target.value)}
                        placeholder="Defaults to ApiUser"
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="onboard-nc-ip">
                        Whitelisted ClientIp (IPv4)
                      </FieldLabel>
                      <Input
                        id="onboard-nc-ip"
                        autoComplete="off"
                        className="font-mono"
                        value={ncClientIp}
                        onChange={(e) => setNcClientIp(e.target.value)}
                        required
                      />
                    </Field>
                  </>
                ) : null}

                {currentProvider === "namecom" ? (
                  <>
                    <Field>
                      <FieldLabel htmlFor="onboard-nm-user">
                        Name.com Username
                      </FieldLabel>
                      <Input
                        ref={credentialInputRef}
                        id="onboard-nm-user"
                        autoComplete="off"
                        value={nmUsername}
                        onChange={(e) => setNmUsername(e.target.value)}
                        required
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="onboard-nm-token">API Token</FieldLabel>
                      <Input
                        id="onboard-nm-token"
                        type="password"
                        autoComplete="off"
                        value={nmToken}
                        onChange={(e) => setNmToken(e.target.value)}
                        required
                      />
                    </Field>
                  </>
                ) : null}

                {currentProvider === "cloudflare" ? (
                  <>
                    <Field>
                      <FieldLabel htmlFor="onboard-cf-token">
                        Scoped API Token
                      </FieldLabel>
                      <Input
                        ref={credentialInputRef}
                        id="onboard-cf-token"
                        type="password"
                        autoComplete="off"
                        value={cfToken}
                        onChange={(e) => setCfToken(e.target.value)}
                        placeholder="cf_scoped_token…"
                        required
                      />
                      <FieldDescription>
                        Requires Zone Read/Edit, DNS Read/Edit, Zone Settings Edit, SSL Read.
                      </FieldDescription>
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="onboard-cf-account">
                        Account ID (optional)
                      </FieldLabel>
                      <Input
                        id="onboard-cf-account"
                        autoComplete="off"
                        className="font-mono"
                        value={cfAccountId}
                        onChange={(e) => setCfAccountId(e.target.value)}
                        placeholder="Auto-discovered if omitted"
                      />
                    </Field>
                  </>
                ) : null}

                {currentProvider === "vercel" ? (
                  <>
                    <Field>
                      <FieldLabel htmlFor="onboard-vc-auth">
                        Authorization Mode
                      </FieldLabel>
                      <Select
                        value={vcAuthMethod}
                        onValueChange={(v) =>
                          setVcAuthMethod(v as "pat" | "oauth")
                        }
                      >
                        <SelectTrigger id="onboard-vc-auth" className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            <SelectItem value="pat">
                              Vercel Access Token (Bearer)
                            </SelectItem>
                            <SelectItem value="oauth">
                              Vercel OAuth Token
                            </SelectItem>
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="onboard-vc-token">Access Token</FieldLabel>
                      <Input
                        ref={credentialInputRef}
                        id="onboard-vc-token"
                        type="password"
                        autoComplete="off"
                        value={vcToken}
                        onChange={(e) => setVcToken(e.target.value)}
                        placeholder="vercel_token_…"
                        required
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="onboard-vc-team">
                        Default Team ID (optional)
                      </FieldLabel>
                      <Input
                        id="onboard-vc-team"
                        autoComplete="off"
                        className="font-mono"
                        value={vcTeamId}
                        onChange={(e) => setVcTeamId(e.target.value)}
                        placeholder="team_…"
                      />
                    </Field>
                  </>
                ) : null}

                {errorMsg ? (
                  <Alert variant="destructive">
                    <AlertTitle>Connection Error</AlertTitle>
                    <AlertDescription>{errorMsg}</AlertDescription>
                  </Alert>
                ) : null}
              </FieldGroup>
            </div>
          </CardContent>

          <CardFooter className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <span className="text-xs text-muted-foreground">
              {currentIsRequired
                ? "Required: GoDaddy, Cloudflare, and Vercel must be verified before entering dymn."
                : "Optional: Connect API credentials if eligible, or skip and add domains manually in Domains."}
            </span>

            {canManage ? (
              <div className="flex flex-wrap items-center gap-2">
                {!currentIsRequired && stepIndex < PROVIDER_ORDER.length - 1 ? (
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={isConnecting || isCompleting}
                    onClick={() => switchToStep(stepIndex + 1)}
                  >
                    Skip {spec.displayName} (Optional)
                  </Button>
                ) : null}

                {allRequiredConnected ? (
                  <Button
                    type="button"
                    variant={stepIndex === PROVIDER_ORDER.length - 1 ? "default" : "outline"}
                    disabled={isCompleting || isConnecting}
                    onClick={() => void finalizeOnboarding()}
                  >
                    {isCompleting ? (
                      <>
                        <Spinner className="size-4" />
                        <span>Syncing Infrastructure…</span>
                      </>
                    ) : (
                      <>
                        <span>Skip &amp; Launch dymn</span>
                        <ArrowRightIcon className="size-4" aria-hidden="true" />
                      </>
                    )}
                  </Button>
                ) : null}

                <Button
                  type="submit"
                  variant={
                    !currentIsRequired && allRequiredConnected ? "outline" : "default"
                  }
                  disabled={isConnecting || isCompleting}
                >
                  {isConnecting ? (
                    <>
                      <Spinner className="size-4" />
                      <span>Verifying {spec.displayName}…</span>
                    </>
                  ) : stepIndex < PROVIDER_ORDER.length - 1 ? (
                    <>
                      <span>Verify &amp; Connect {spec.displayName}</span>
                      <ArrowRightIcon className="size-4" aria-hidden="true" />
                    </>
                  ) : (
                    <>
                      <span>Connect {spec.displayName} &amp; Launch dymn</span>
                      <ArrowRightIcon className="size-4" aria-hidden="true" />
                    </>
                  )}
                </Button>
              </div>
            ) : null}
          </CardFooter>
        </form>
      </Card>
    </div>
  );
}
