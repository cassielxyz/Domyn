"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRightIcon,
  CheckCircle2Icon,
  GlobeIcon,
  InfoIcon,
  PlugIcon,
  ShieldCheckIcon,
  SkipForwardIcon,
} from "lucide-react";
import { toast } from "sonner";
import type { ProviderType } from "@/db/schema";
import type { SanitizedProviderConnection } from "@/lib/providers/connections";
import { PROVIDER_CATALOG, PROVIDER_ORDER } from "@/lib/providers/metadata";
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

export function ProviderOnboardingWizard({
  initialConnections,
  egressIpv4Hint,
  canManage,
  onFinished,
}: {
  initialConnections: SanitizedProviderConnection[];
  egressIpv4Hint: string | null;
  canManage: boolean;
  onFinished?: () => void;
}) {
  const router = useRouter();
  const [connections, setConnections] = React.useState(initialConnections);
  const [skippedProviders, setSkippedProviders] = React.useState<
    Set<ProviderType>
  >(new Set());

  const firstUnconnectedIdx = Math.max(
    0,
    PROVIDER_ORDER.findIndex(
      (p) => !initialConnections.some((c) => c.provider === p && c.status !== "disconnected"),
    ),
  );
  const [stepIndex, setStepIndex] = React.useState(firstUnconnectedIdx);

  const currentProvider = PROVIDER_ORDER[stepIndex]!;
  const spec = PROVIDER_CATALOG[currentProvider];
  const existingConn = connections.find(
    (c) => c.provider === currentProvider && c.status !== "disconnected",
  );

  const [label, setLabel] = React.useState(`${spec.displayName} Account`);
  const [environment, setEnvironment] = React.useState<"production" | "sandbox">(
    "production",
  );

  // Provider credential fields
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
  const [isSyncingAll, setIsSyncingAll] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  function switchToStep(nextIdx: number) {
    const nextProvider = PROVIDER_ORDER[nextIdx]!;
    setStepIndex(nextIdx);
    setLabel(`${PROVIDER_CATALOG[nextProvider].displayName} Account`);
    setEnvironment("production");
    setErrorMsg(null);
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
        setErrorMsg(data.error ?? `Failed to connect ${spec.displayName}.`);
        return;
      }

      setConnections((prev) => [
        ...prev.filter((c) => c.id !== data.connection!.id),
        data.connection!,
      ]);
      setSkippedProviders((prev) => {
        const next = new Set(prev);
        next.delete(currentProvider);
        return next;
      });
      toast.success(`${spec.displayName} verified and connected.`);

      if (stepIndex < PROVIDER_ORDER.length - 1) {
        switchToStep(stepIndex + 1);
      } else {
        await handleFinishAndDiscover();
      }
    } finally {
      setIsConnecting(false);
    }
  }

  function handleSkipStep() {
    setSkippedProviders((prev) => new Set(prev).add(currentProvider));
    if (stepIndex < PROVIDER_ORDER.length - 1) {
      switchToStep(stepIndex + 1);
    } else {
      void handleFinishAndDiscover();
    }
  }

  async function handleFinishAndDiscover() {
    setIsSyncingAll(true);
    try {
      const connectedCount = connections.filter(
        (c) => c.status !== "disconnected",
      ).length;
      if (connectedCount > 0) {
        const res = await fetch("/api/domains/sync", { method: "POST" });
        const syncData = (await res.json().catch(() => ({}))) as {
          discoveredDomains?: number;
        };
        toast.success(
          `Synced ${syncData.discoveredDomains ?? 0} domain(s) across ${connectedCount} provider(s).`,
        );
      }
      if (onFinished) {
        onFinished();
      } else {
        router.push(connectedCount > 0 ? "/domains" : "/?skipOnboarding=1");
        router.refresh();
      }
    } finally {
      setIsSyncingAll(false);
    }
  }

  const connectedProvidersCount = new Set(
    connections.filter((c) => c.status !== "disconnected").map((c) => c.provider),
  ).size;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col justify-between gap-3 border-b border-border pb-4 sm:flex-row sm:items-center">
        <div className="flex flex-col gap-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="font-mono text-[11px] tabular-nums">
              Step {stepIndex + 1} of {PROVIDER_ORDER.length}
            </Badge>
            <h1 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
              Connect Your Provider Accounts
            </h1>
          </div>
          <p className="text-sm text-muted-foreground">
            Connect GoDaddy, Namecheap, Name.com, Cloudflare, and Vercel one by one to discover and automate your domains.
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={isSyncingAll}
          onClick={() => void handleFinishAndDiscover()}
        >
          {isSyncingAll ? (
            <>
              <Spinner className="size-3.5" />
              <span>Syncing…</span>
            </>
          ) : (
            <>
              <GlobeIcon className="size-4" aria-hidden="true" />
              <span>
                {connectedProvidersCount > 0
                  ? "Finish & Sync Domains"
                  : "Skip Setup"}
              </span>
            </>
          )}
        </Button>
      </div>

      {/* Sequential Stepper Navigation */}
      <nav
        aria-label="Provider connection steps"
        className="grid grid-cols-2 gap-2 sm:grid-cols-5"
      >
        {PROVIDER_ORDER.map((prov, idx) => {
          const itemSpec = PROVIDER_CATALOG[prov];
          const isConnected = connections.some(
            (c) => c.provider === prov && c.status !== "disconnected",
          );
          const isSkipped = skippedProviders.has(prov);
          const isCurrent = idx === stepIndex;

          return (
            <button
              key={prov}
              type="button"
              onClick={() => switchToStep(idx)}
              className={cn(
                "flex flex-col gap-1 rounded-lg border px-3 py-2.5 text-left transition-colors min-w-0",
                isCurrent
                  ? "border-primary bg-accent/60 text-foreground"
                  : "border-border bg-card text-muted-foreground hover:border-foreground/30 hover:text-foreground",
              )}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="font-mono text-[11px] tabular-nums">
                  0{idx + 1}
                </span>
                {isConnected ? (
                  <CheckCircle2Icon
                    className="size-3.5 shrink-0 text-[var(--status-success-fg)]"
                    aria-hidden="true"
                  />
                ) : isSkipped ? (
                  <span className="text-[10px] text-muted-foreground">Skipped</span>
                ) : null}
              </div>
              <span className="truncate text-xs font-medium text-foreground">
                {itemSpec.displayName}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Active Provider Connection Card */}
      <Card className="border-border bg-card shadow-none">
        <CardHeader className="border-b border-border pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-muted">
                <PlugIcon className="size-4 text-foreground" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <CardTitle className="text-base font-semibold">
                  Connect {spec.displayName}
                </CardTitle>
                <CardDescription className="text-xs">
                  Credentials are encrypted server-side (`AES-256-GCM`) and never returned to the browser.
                </CardDescription>
              </div>
            </div>
            {existingConn ? (
              <StatusBadge tone="success" label={`Connected (${existingConn.maskedPreview})`} />
            ) : (
              <StatusBadge tone="neutral" label="Pending" />
            )}
          </div>
        </CardHeader>

        <form onSubmit={(e) => void handleConnectStep(e)} noValidate>
          <CardContent className="grid grid-cols-1 gap-6 pt-5 lg:grid-cols-12">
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
                        id="onboard-cf-token"
                        type="password"
                        autoComplete="off"
                        value={cfToken}
                        onChange={(e) => setCfToken(e.target.value)}
                        placeholder="cf_scoped_token…"
                        required
                      />
                      <FieldDescription>
                        Zone Read/Edit, DNS Read/Edit, Zone Settings Edit, SSL Read.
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
                              Sign in with Vercel OAuth Token
                            </SelectItem>
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="onboard-vc-token">Access Token</FieldLabel>
                      <Input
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
                    <AlertTitle>Verification Failed</AlertTitle>
                    <AlertDescription>{errorMsg}</AlertDescription>
                  </Alert>
                ) : null}
              </FieldGroup>
            </div>

            {/* Right column: Required Scopes & Provider Limitations */}
            <div className="flex flex-col gap-3 lg:col-span-5">
              <div className="rounded-md border border-border bg-muted/30 p-3.5 text-xs">
                <div className="flex items-center gap-1.5 font-medium text-foreground mb-2">
                  <ShieldCheckIcon className="size-3.5 text-primary" aria-hidden="true" />
                  <span>Required Permissions</span>
                </div>
                <ul className="flex flex-wrap gap-1.5">
                  {spec.requiredScopesSummary.map((scope) => (
                    <Badge
                      key={scope}
                      variant="outline"
                      className="max-w-full whitespace-normal break-words text-left font-normal text-[11px]"
                    >
                      {scope}
                    </Badge>
                  ))}
                </ul>
              </div>

              <div className="rounded-md border border-border bg-card p-3.5 text-xs">
                <div className="flex items-center gap-1.5 font-medium text-foreground mb-2">
                  <InfoIcon className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  <span>API Notes &amp; Limitations</span>
                </div>
                <ul className="flex flex-col gap-1.5 text-muted-foreground">
                  {spec.limitations.map((lim, i) => (
                    <li key={i} className="leading-relaxed">
                      • {lim}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </CardContent>

          <CardFooter className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleSkipStep}
            >
              <SkipForwardIcon className="size-4" aria-hidden="true" />
              <span>
                {stepIndex < PROVIDER_ORDER.length - 1
                  ? `Skip ${spec.displayName}`
                  : "Skip & Finish Setup"}
              </span>
            </Button>

            {canManage ? (
              <Button type="submit" disabled={isConnecting || isSyncingAll}>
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
                    <span>Connect {spec.displayName} &amp; Sync Domains</span>
                    <ArrowRightIcon className="size-4" aria-hidden="true" />
                  </>
                )}
              </Button>
            ) : null}
          </CardFooter>
        </form>
      </Card>
    </div>
  );
}
