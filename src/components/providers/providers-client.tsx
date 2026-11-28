"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  KeyRoundIcon,
  RefreshCwIcon,
  Trash2Icon,
} from "lucide-react";
import { toast } from "sonner";
import type { ProviderType } from "@/db/schema";
import type { SanitizedProviderConnection } from "@/lib/providers/connections";
import { PROVIDER_CATALOG, PROVIDER_ORDER } from "@/lib/providers/metadata";
import type { ProviderMetadataSpec } from "@/lib/providers/types";
import { StatusBadge, statusToneFromValue } from "@/components/shared/status-badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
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
import { Spinner } from "@/components/ui/spinner";
import { ProviderConnectDialog } from "./provider-connect-dialog";

function formatShortDate(iso: string | null): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(iso));
}

export function ProvidersClient({
  initialConnections,
  canManage,
  egressIpv4Hint,
}: {
  initialConnections: SanitizedProviderConnection[];
  canManage: boolean;
  egressIpv4Hint: string | null;
}) {
  const router = useRouter();
  const [connections, setConnections] = React.useState(initialConnections);
  const [dialogSpec, setDialogSpec] = React.useState<ProviderMetadataSpec | null>(null);
  const [reconnectTarget, setReconnectTarget] =
    React.useState<SanitizedProviderConnection | null>(null);
  const [disconnectTarget, setDisconnectTarget] =
    React.useState<SanitizedProviderConnection | null>(null);
  const [verifyingId, setVerifyingId] = React.useState<string | null>(null);
  const [isDisconnecting, setIsDisconnecting] = React.useState(false);

  async function refreshConnections() {
    const res = await fetch("/api/providers");
    if (res.ok) {
      const data = (await res.json()) as {
        connections: SanitizedProviderConnection[];
      };
      setConnections(data.connections);
    }
    router.refresh();
  }

  async function handleVerify(conn: SanitizedProviderConnection) {
    setVerifyingId(conn.id);
    try {
      const res = await fetch(`/api/providers/${conn.id}/verify`, {
        method: "POST",
      });
      const data = (await res.json().catch(() => ({}))) as {
        connection?: SanitizedProviderConnection;
        error?: string;
      };
      if (!res.ok || !data.connection) {
        toast.error(data.error ?? "Verification failed.");
        return;
      }
      setConnections((prev) =>
        prev.map((c) => (c.id === conn.id ? data.connection! : c)),
      );
      toast.success(
        data.connection.status === "connected"
          ? `${PROVIDER_CATALOG[conn.provider].displayName} verified.`
          : `Status updated: ${data.connection.status}`,
      );
    } finally {
      setVerifyingId(null);
    }
  }

  async function confirmDisconnect() {
    if (!disconnectTarget) return;
    setIsDisconnecting(true);
    try {
      const res = await fetch(`/api/providers/${disconnectTarget.id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        toast.error(data.error ?? "Could not disconnect provider.");
        return;
      }
      toast.success(
        `${PROVIDER_CATALOG[disconnectTarget.provider].displayName} disconnected.`,
      );
      setDisconnectTarget(null);
      await refreshConnections();
    } finally {
      setIsDisconnecting(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col justify-between gap-2 border-b border-border pb-5 md:flex-row md:items-end">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            Provider Connections
          </h1>
          <p className="text-sm text-muted-foreground">
            Connect registrar, DNS edge, and deployment accounts once. Credentials are
            AES-256-GCM encrypted server-side.
          </p>
        </div>
        {!canManage ? (
          <Badge variant="outline">Read-only role (Admin/Owner required to connect)</Badge>
        ) : (
          <Button asChild variant="outline" size="sm">
            <Link href="/settings">Account &amp; Overview</Link>
          </Button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {PROVIDER_ORDER.map((providerKey: ProviderType) => {
          const spec = PROVIDER_CATALOG[providerKey];
          const activeList = connections.filter((c) => c.provider === providerKey);
          const primary = activeList[0] ?? null;

          return (
            <Card
              key={providerKey}
              className="flex min-w-0 flex-col justify-between border-border bg-card shadow-none"
            >
              <CardHeader className="min-w-0 gap-2">
                <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <div className="flex items-center gap-2">
                      <CardTitle className="text-base font-semibold">
                        {spec.displayName}
                      </CardTitle>
                      <Badge variant="secondary" className="text-[11px] capitalize">
                        {spec.category.replace("_", " ")}
                      </Badge>
                    </div>
                    <CardDescription className="text-xs">
                      {primary
                        ? `${primary.label} · ${primary.externalAccountName ?? "Connected"}`
                        : "Not connected to this workspace"}
                    </CardDescription>
                  </div>

                  <StatusBadge
                    tone={primary ? statusToneFromValue(primary.status) : "neutral"}
                    label={primary ? primary.status.replace("_", " ") : "not connected"}
                  />
                </div>
              </CardHeader>

              <CardContent className="flex flex-col gap-4">
                {primary ? (
                  <div className="flex flex-col gap-2 rounded-md border border-border bg-muted/30 p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">Credential</span>
                      <span className="font-mono text-foreground">
                        {primary.maskedPreview}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">Environment</span>
                      <span className="capitalize text-foreground">
                        {primary.environment} ({primary.authMethod})
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">Last Verified</span>
                      <span className="tabular-nums text-foreground">
                        {formatShortDate(primary.lastVerifiedAt)}
                      </span>
                    </div>
                    {primary.tokenExpiresAt ? (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-muted-foreground">Token Expires</span>
                        <span className="tabular-nums text-foreground">
                          {formatShortDate(primary.tokenExpiresAt)}
                        </span>
                      </div>
                    ) : null}
                    {primary.lastErrorMessage ? (
                      <div className="mt-1 flex items-start gap-1.5 rounded border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] p-2 text-[var(--status-danger-fg)]">
                        <AlertTriangleIcon
                          aria-hidden="true"
                          className="mt-0.5 size-3.5 shrink-0"
                        />
                        <span>{primary.lastErrorMessage}</span>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                <div className="flex flex-col gap-1.5">
                  <span className="text-xs font-medium text-foreground">
                    Required Permissions
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {(primary?.scopes.length ? primary.scopes : spec.requiredScopesSummary).map(
                      (scope) => (
                        <Badge
                          key={scope}
                          variant="outline"
                          className="max-w-full whitespace-normal break-words text-left font-mono text-[11px] font-normal"
                        >
                          {scope}
                        </Badge>
                      ),
                    )}
                  </div>
                </div>

                <div className="flex flex-col gap-1 text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">Platform Notes</span>
                  <ul className="flex flex-col gap-1">
                    {spec.limitations.slice(0, 2).map((lim) => (
                      <li key={lim}>• {lim}</li>
                    ))}
                  </ul>
                </div>
              </CardContent>

              <CardFooter className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
                {primary ? (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="domyn-pressable min-h-9"
                        disabled={verifyingId === primary.id}
                        onClick={() => handleVerify(primary)}
                      >
                        {verifyingId === primary.id ? (
                          <Spinner data-icon="inline-start" />
                        ) : (
                          <CheckCircle2Icon data-icon="inline-start" aria-hidden="true" />
                        )}
                        {verifyingId === primary.id ? "Verifying…" : "Verify"}
                      </Button>

                      {canManage ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="domyn-pressable min-h-9"
                          onClick={() => {
                            setReconnectTarget(primary);
                            setDialogSpec(spec);
                          }}
                        >
                          <RefreshCwIcon data-icon="inline-start" aria-hidden="true" />
                          Reconnect
                        </Button>
                      ) : null}
                    </div>

                    {canManage ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="min-h-9 text-destructive hover:text-destructive"
                        onClick={() => setDisconnectTarget(primary)}
                      >
                        <Trash2Icon data-icon="inline-start" aria-hidden="true" />
                        Disconnect
                      </Button>
                    ) : null}
                  </>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    className="domyn-pressable min-h-10 w-full sm:w-auto"
                    disabled={!canManage}
                    onClick={() => {
                      setReconnectTarget(null);
                      setDialogSpec(spec);
                    }}
                  >
                    <KeyRoundIcon data-icon="inline-start" aria-hidden="true" />
                    Connect {spec.displayName}
                  </Button>
                )}
              </CardFooter>
            </Card>
          );
        })}
      </div>

      {dialogSpec ? (
        <ProviderConnectDialog
          key={`${dialogSpec.provider}-${reconnectTarget?.id ?? "new"}`}
          open={Boolean(dialogSpec)}
          onOpenChange={(isOpen) => {
            if (!isOpen) {
              setDialogSpec(null);
              setReconnectTarget(null);
            }
          }}
          spec={dialogSpec}
          existingConnection={reconnectTarget}
          egressIpv4Hint={egressIpv4Hint}
          onSuccess={refreshConnections}
        />
      ) : null}

      <AlertDialog
        open={Boolean(disconnectTarget)}
        onOpenChange={(isOpen) => {
          if (!isOpen) setDisconnectTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Disconnect{" "}
              {disconnectTarget
                ? PROVIDER_CATALOG[disconnectTarget.provider].displayName
                : "Provider"}
              ?
            </AlertDialogTitle>
            <AlertDialogDescription>
              This immediately deletes the encrypted credential from the Domyn vault and
              stops automated sync or DNS changes through this connection. Existing live
              DNS records remain untouched.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDisconnecting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDisconnect}
              disabled={isDisconnecting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {isDisconnecting ? "Disconnecting…" : "Disconnect Provider"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
