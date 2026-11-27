"use client";

import * as React from "react";
import { InfoIcon, ShieldCheckIcon } from "lucide-react";
import { toast } from "sonner";
import type { ProviderType } from "@/db/schema";
import type { ProviderMetadataSpec } from "@/lib/providers/types";
import type { SanitizedProviderConnection } from "@/lib/providers/connections";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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

export function ProviderConnectDialog({
  open,
  onOpenChange,
  spec,
  existingConnection,
  egressIpv4Hint,
  onSuccess,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  spec: ProviderMetadataSpec;
  existingConnection?: SanitizedProviderConnection | null;
  egressIpv4Hint: string | null;
  onSuccess: () => void;
}) {
  const isReconnect = Boolean(existingConnection);
  const [label, setLabel] = React.useState(
    existingConnection?.label ?? `${spec.displayName} Account`,
  );
  const [environment, setEnvironment] = React.useState<"production" | "sandbox">(
    (existingConnection?.environment as "production" | "sandbox") ?? "production",
  );

  // GoDaddy fields
  const [gdAuthMethod, setGdAuthMethod] = React.useState<"pat" | "sso_key">("pat");
  const [gdToken, setGdToken] = React.useState("");
  const [gdApiKey, setGdApiKey] = React.useState("");
  const [gdApiSecret, setGdApiSecret] = React.useState("");

  // Namecheap fields
  const [ncApiUser, setNcApiUser] = React.useState("");
  const [ncApiKey, setNcApiKey] = React.useState("");
  const [ncUserName, setNcUserName] = React.useState("");
  const [ncClientIp, setNcClientIp] = React.useState(egressIpv4Hint ?? "203.0.113.10");

  // Name.com fields
  const [nmUsername, setNmUsername] = React.useState("");
  const [nmToken, setNmToken] = React.useState("");

  // Cloudflare fields
  const [cfToken, setCfToken] = React.useState("");
  const [cfAccountId, setCfAccountId] = React.useState("");

  // Vercel fields
  const [vcAuthMethod, setVcAuthMethod] = React.useState<"pat" | "oauth">("pat");
  const [vcToken, setVcToken] = React.useState("");
  const [vcTeamId, setVcTeamId] = React.useState("");

  const [isPending, setIsPending] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  function buildPayload(): Record<string, unknown> {
    const provider: ProviderType = spec.provider;
    switch (provider) {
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

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMsg(null);
    setIsPending(true);

    try {
      const endpoint = existingConnection
        ? `/api/providers/${existingConnection.id}/reconnect`
        : "/api/providers/connect";

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildPayload()),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setErrorMsg(data.error ?? "Failed to verify and save provider credentials.");
        return;
      }
      toast.success(
        isReconnect
          ? `${spec.displayName} credentials updated.`
          : `${spec.displayName} connected.`,
      );
      onOpenChange(false);
      onSuccess();
    } catch {
      setErrorMsg("Network error while verifying provider connection.");
    } finally {
      setIsPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {isReconnect
              ? `Reconnect ${spec.displayName}`
              : `Connect ${spec.displayName}`}
          </DialogTitle>
          <DialogDescription>
            Credentials are encrypted on the server with AES-256-GCM and never returned
            to the browser.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          {errorMsg ? (
            <Alert variant="destructive">
              <InfoIcon aria-hidden="true" />
              <AlertTitle>Verification failed</AlertTitle>
              <AlertDescription>{errorMsg}</AlertDescription>
            </Alert>
          ) : null}

          <FieldGroup className="gap-4">
            <Field>
              <FieldLabel htmlFor="conn-label">Connection label</FieldLabel>
              <Input
                id="conn-label"
                name="label"
                autoComplete="off"
                placeholder={`${spec.displayName} Production…`}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                required
              />
            </Field>

            {spec.supportsSandbox ? (
              <Field>
                <FieldLabel htmlFor="conn-env">Environment</FieldLabel>
                <Select
                  value={environment}
                  onValueChange={(v) => setEnvironment(v as "production" | "sandbox")}
                >
                  <SelectTrigger id="conn-env">
                    <SelectValue placeholder="Select environment" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="production">Production</SelectItem>
                      <SelectItem value="sandbox">Sandbox / Evaluation</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
            ) : null}

            {spec.provider === "godaddy" ? (
              <>
                <Field>
                  <FieldLabel htmlFor="gd-auth-method">Authentication method</FieldLabel>
                  <Select
                    value={gdAuthMethod}
                    onValueChange={(v) => setGdAuthMethod(v as "pat" | "sso_key")}
                  >
                    <SelectTrigger id="gd-auth-method">
                      <SelectValue placeholder="Choose auth method" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="pat">
                          Personal Access Token (Recommended)
                        </SelectItem>
                        <SelectItem value="sso_key">
                          Legacy API Key & Secret (sso-key)
                        </SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
                {gdAuthMethod === "pat" ? (
                  <Field>
                    <FieldLabel htmlFor="gd-pat">Personal Access Token</FieldLabel>
                    <Input
                      id="gd-pat"
                      type="password"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder="gd_pat_…"
                      value={gdToken}
                      onChange={(e) => setGdToken(e.target.value)}
                      required
                    />
                  </Field>
                ) : (
                  <>
                    <Field>
                      <FieldLabel htmlFor="gd-key">API Key</FieldLabel>
                      <Input
                        id="gd-key"
                        type="password"
                        autoComplete="off"
                        spellCheck={false}
                        placeholder="GoDaddy Key…"
                        value={gdApiKey}
                        onChange={(e) => setGdApiKey(e.target.value)}
                        required
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="gd-secret">API Secret</FieldLabel>
                      <Input
                        id="gd-secret"
                        type="password"
                        autoComplete="off"
                        spellCheck={false}
                        placeholder="GoDaddy Secret…"
                        value={gdApiSecret}
                        onChange={(e) => setGdApiSecret(e.target.value)}
                        required
                      />
                    </Field>
                  </>
                )}
              </>
            ) : null}

            {spec.provider === "namecheap" ? (
              <>
                <Alert>
                  <InfoIcon aria-hidden="true" />
                  <AlertTitle>IPv4 Allowlist Required</AlertTitle>
                  <AlertDescription>
                    Add your server&apos;s public IPv4 in Namecheap{" "}
                    <span className="font-medium">
                      Profile → Tools → Namecheap API Access
                    </span>
                    .
                  </AlertDescription>
                </Alert>
                <Field>
                  <FieldLabel htmlFor="nc-user">ApiUser</FieldLabel>
                  <Input
                    id="nc-user"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="acme_api_user…"
                    value={ncApiUser}
                    onChange={(e) => setNcApiUser(e.target.value)}
                    required
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="nc-key">ApiKey</FieldLabel>
                  <Input
                    id="nc-key"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="Namecheap API Key…"
                    value={ncApiKey}
                    onChange={(e) => setNcApiKey(e.target.value)}
                    required
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="nc-username">Account UserName (optional)</FieldLabel>
                  <Input
                    id="nc-username"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="Defaults to ApiUser…"
                    value={ncUserName}
                    onChange={(e) => setNcUserName(e.target.value)}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="nc-ip">Whitelisted ClientIp (IPv4)</FieldLabel>
                  <Input
                    id="nc-ip"
                    autoComplete="off"
                    spellCheck={false}
                    className="font-mono"
                    placeholder="203.0.113.10…"
                    value={ncClientIp}
                    onChange={(e) => setNcClientIp(e.target.value)}
                    required
                  />
                  <FieldDescription>
                    Must exactly match an allowlisted IPv4 on your Namecheap account.
                  </FieldDescription>
                </Field>
              </>
            ) : null}

            {spec.provider === "namecom" ? (
              <>
                <Field>
                  <FieldLabel htmlFor="nm-user">Name.com Username</FieldLabel>
                  <Input
                    id="nm-user"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={
                      environment === "sandbox" ? "username-test…" : "username…"
                    }
                    value={nmUsername}
                    onChange={(e) => setNmUsername(e.target.value)}
                    required
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="nm-token">API Token</FieldLabel>
                  <Input
                    id="nm-token"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="Name.com API Token…"
                    value={nmToken}
                    onChange={(e) => setNmToken(e.target.value)}
                    required
                  />
                </Field>
              </>
            ) : null}

            {spec.provider === "cloudflare" ? (
              <>
                <Field>
                  <FieldLabel htmlFor="cf-token">Scoped API Token</FieldLabel>
                  <Input
                    id="cf-token"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="cf_scoped_token…"
                    value={cfToken}
                    onChange={(e) => setCfToken(e.target.value)}
                    required
                  />
                  <FieldDescription>
                    Required scopes: Zone Read/Edit, DNS Read/Edit, Zone Settings Edit,
                    SSL Read.
                  </FieldDescription>
                </Field>
                <Field>
                  <FieldLabel htmlFor="cf-account">
                    Account ID (optional — auto-discovered)
                  </FieldLabel>
                  <Input
                    id="cf-account"
                    autoComplete="off"
                    spellCheck={false}
                    className="font-mono"
                    placeholder="32-character Cloudflare Account ID…"
                    value={cfAccountId}
                    onChange={(e) => setCfAccountId(e.target.value)}
                  />
                </Field>
              </>
            ) : null}

            {spec.provider === "vercel" ? (
              <>
                <Field>
                  <FieldLabel htmlFor="vc-auth">Authorization Mode</FieldLabel>
                  <Select
                    value={vcAuthMethod}
                    onValueChange={(v) => setVcAuthMethod(v as "pat" | "oauth")}
                  >
                    <SelectTrigger id="vc-auth">
                      <SelectValue placeholder="Select mode" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="pat">Vercel Access Token (Bearer)</SelectItem>
                        <SelectItem value="oauth">
                          Sign in with Vercel OAuth Token
                        </SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel htmlFor="vc-token">Access Token</FieldLabel>
                  <Input
                    id="vc-token"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="vercel_token_…"
                    value={vcToken}
                    onChange={(e) => setVcToken(e.target.value)}
                    required
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="vc-team">Default Team ID (optional)</FieldLabel>
                  <Input
                    id="vc-team"
                    autoComplete="off"
                    spellCheck={false}
                    className="font-mono"
                    placeholder="team_…"
                    value={vcTeamId}
                    onChange={(e) => setVcTeamId(e.target.value)}
                  />
                </Field>
              </>
            ) : null}
          </FieldGroup>

          <div className="rounded-md border border-border bg-muted/40 p-3">
            <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
              <ShieldCheckIcon aria-hidden="true" className="size-3.5 text-primary" />
              <span>API Limitations & Safety Notes</span>
            </div>
            <ul className="mt-1.5 flex flex-col gap-1 text-xs text-muted-foreground">
              {spec.limitations.map((item) => (
                <li key={item}>• {item}</li>
              ))}
            </ul>
          </div>

          <FieldError />

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" className="domyn-pressable" disabled={isPending}>
              {isPending ? <Spinner data-icon="inline-start" /> : null}
              {isPending
                ? "Verifying…"
                : isReconnect
                  ? "Verify & Update"
                  : `Connect ${spec.displayName}`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
