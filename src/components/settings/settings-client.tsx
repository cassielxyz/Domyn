"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ActivityIcon,
  ClockAlertIcon,
  GlobeIcon,
  PlugIcon,
  ShieldCheckIcon,
  Trash2Icon,
  TriangleIcon,
  UserPlusIcon,
} from "lucide-react";
import { toast } from "sonner";
import type { OverviewSnapshot } from "@/lib/dashboard/overview";
import type { SanitizedProviderConnection } from "@/lib/providers/connections";
import { PROVIDER_CATALOG } from "@/lib/providers/metadata";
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
import {
  Field,
  FieldError,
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

export interface WorkspaceMemberItem {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: string;
  createdAt: string;
}

function formatShortDate(iso: string): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(iso));
}

function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

export function SettingsClient({
  workspaceName,
  workspaceSlug,
  currentUserRole,
  canManageMembers,
  overview,
  connections,
  initialMembers,
}: {
  workspaceName: string;
  workspaceSlug: string;
  currentUserRole: string;
  canManageMembers: boolean;
  overview: OverviewSnapshot;
  connections: SanitizedProviderConnection[];
  initialMembers: WorkspaceMemberItem[];
}) {
  const router = useRouter();
  const [members, setMembers] = React.useState(initialMembers);
  const [inviteEmail, setInviteEmail] = React.useState("");
  const [inviteRole, setInviteRole] = React.useState<"admin" | "operator" | "viewer">(
    "operator",
  );
  const [memberError, setMemberError] = React.useState<string | null>(null);
  const [isAddingMember, setIsAddingMember] = React.useState(false);

  async function refreshMembers() {
    const res = await fetch("/api/workspaces/members");
    if (res.ok) {
      const data = (await res.json()) as { members: WorkspaceMemberItem[] };
      setMembers(data.members);
    }
    router.refresh();
  }

  async function handleAddMember(e: React.FormEvent) {
    e.preventDefault();
    setMemberError(null);
    if (!inviteEmail.trim()) {
      setMemberError("Enter a workspace member email.");
      return;
    }
    setIsAddingMember(true);
    try {
      const res = await fetch("/api/workspaces/members", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: inviteEmail.trim(),
          role: inviteRole,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setMemberError(data.error ?? "Failed to add member.");
        return;
      }
      toast.success(`Added ${inviteEmail.trim()} as ${inviteRole}.`);
      setInviteEmail("");
      await refreshMembers();
    } finally {
      setIsAddingMember(false);
    }
  }

  async function handleRoleChange(
    memberId: string,
    role: "admin" | "operator" | "viewer",
  ) {
    const res = await fetch("/api/workspaces/members", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ memberId, role }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      toast.error(data.error ?? "Failed to update role.");
      return;
    }
    toast.success(`Updated member role to ${role}.`);
    await refreshMembers();
  }

  async function handleRemoveMember(memberId: string) {
    const res = await fetch("/api/workspaces/members", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ memberId }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      toast.error(data.error ?? "Failed to remove member.");
      return;
    }
    toast.success("Member removed from workspace.");
    await refreshMembers();
  }

  const { stats } = overview;
  const metricCards = [
    { label: "Total Domains", value: stats.totalDomains, icon: GlobeIcon, href: "/domains" },
    { label: "Connected Providers", value: stats.connectedProviders, icon: PlugIcon, href: "/providers" },
    { label: "Cloudflare Protected", value: stats.cloudflareProtectedDomains, icon: ShieldCheckIcon, href: "/domains?status=protected" },
    { label: "Vercel Connected", value: stats.vercelConnectedDomains, icon: TriangleIcon, href: "/domains?status=connected" },
    { label: "Pending Configurations", value: stats.pendingConfigurations, icon: ActivityIcon, href: "/automation" },
    { label: "Expiring Soon (30d)", value: stats.expiringDomainsCount, icon: ClockAlertIcon, href: "/domains" },
  ];

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <div className="flex flex-col justify-between gap-3 border-b border-border pb-5 sm:flex-row sm:items-end">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">
            Account, Infrastructure Overview &amp; Settings
          </h1>
          <p className="text-sm text-muted-foreground">
            Unified infrastructure metrics, connected platform accounts, workspace RBAC, and server-side encryption status for{" "}
            <span className="font-medium text-foreground">{workspaceName}</span>.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href="/providers">Manage Providers</Link>
          </Button>
          <Button asChild size="sm">
            <Link href="/domains">Open Domain Manager</Link>
          </Button>
        </div>
      </div>

      {/* Infrastructure Overview Metric Strip (Moved into Account & Settings) */}
      <section aria-label="Account overview metrics" className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
        {metricCards.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.label}
              href={item.href}
              className="group flex flex-col justify-between gap-3 rounded-lg border border-border bg-card p-4 transition-colors hover:border-foreground/25"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  {item.label}
                </span>
                <Icon
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground"
                />
              </div>
              <span className="tabular-nums text-2xl font-semibold tracking-tight text-foreground">
                {item.value}
              </span>
            </Link>
          );
        })}
      </section>

      {/* Connected Accounts + Recent Activity + Expiring Domains */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card className="border-border bg-card shadow-none lg:col-span-5">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-sm font-semibold">
                Connected Platform Accounts
              </CardTitle>
              <Button asChild variant="ghost" size="xs">
                <Link href="/providers">View all</Link>
              </Button>
            </div>
            <CardDescription className="text-xs">
              Server-encrypted provider credentials persisted cleanly across sessions.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {connections.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No connected provider accounts in this workspace.
              </p>
            ) : (
              connections.map((conn) => (
                <div
                  key={conn.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-xs min-w-0"
                >
                  <div className="flex flex-col min-w-0">
                    <span className="font-medium text-foreground">
                      {PROVIDER_CATALOG[conn.provider].displayName}
                    </span>
                    <span className="font-mono text-[11px] text-muted-foreground truncate">
                      {conn.maskedPreview} · {conn.label}
                    </span>
                  </div>
                  <StatusBadge
                    tone={statusToneFromValue(conn.status)}
                    label={conn.status}
                  />
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card className="border-border bg-card shadow-none lg:col-span-7">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-sm font-semibold">
                Expiring Domains &amp; Recent Activities
              </CardTitle>
              <Button asChild variant="ghost" size="xs">
                <Link href="/audit">Full audit log</Link>
              </Button>
            </div>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {overview.expiringDomains.length > 0 ? (
              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Expiring Within 30 Days
                </span>
                {overview.expiringDomains.map((dom) => (
                  <div
                    key={dom.id}
                    className="flex items-center justify-between gap-2 rounded border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-3 py-1.5 text-xs"
                  >
                    <span className="font-mono font-medium text-foreground">
                      {dom.fqdn}
                    </span>
                    <span className="tabular-nums text-muted-foreground">
                      Expires {formatShortDate(dom.expiresAt)}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}

            <div className="flex flex-col gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Recent Activities
              </span>
              {overview.recentActivities.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No recent infrastructure activities logged yet.
                </p>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {overview.recentActivities.slice(0, 6).map((act) => (
                    <div
                      key={act.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded border border-border px-2.5 py-1.5 text-xs min-w-0"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono font-medium text-foreground truncate">
                          {act.action}
                        </span>
                        {act.resourceId ? (
                          <span className="font-mono text-muted-foreground truncate">
                            {act.resourceId}
                          </span>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-2">
                        <StatusBadge
                          tone={statusToneFromValue(act.outcome)}
                          label={act.outcome}
                        />
                        <span className="tabular-nums text-[11px] text-muted-foreground">
                          {formatDateTime(act.createdAt)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Workspace & Vault Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card className="border-border bg-card shadow-none">
          <CardHeader>
            <CardTitle className="text-sm font-semibold">Active Workspace</CardTitle>
            <CardDescription>{workspaceSlug}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Workspace Name</span>
              <span className="font-medium">{workspaceName}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Your Role</span>
              <Badge variant="outline" className="capitalize">
                {currentUserRole}
              </Badge>
            </div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card shadow-none">
          <CardHeader>
            <CardTitle className="text-sm font-semibold">Credential Vault</CardTitle>
            <CardDescription>
              OWASP ASVS v5.0 L2/L3 envelope encryption
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Cipher Suite</span>
              <span className="font-mono text-xs">AES-256-GCM + HKDF-SHA256</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Client Credential Exposure</span>
              <span className="font-medium">Blocked (Server-Only)</span>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Session & Isolation Policy */}
      <Alert>
        <ShieldCheckIcon className="size-4" />
        <AlertTitle>Direct Workspace Session Active</AlertTitle>
        <AlertDescription className="text-xs">
          Domyn binds an HttpOnly, SameSite=Lax, HMAC-SHA256 workspace cookie plus an AES-256-GCM server-encrypted backup vault cookie so connected accounts persist cleanly across sessions without repetitive re-login.
        </AlertDescription>
      </Alert>

      {/* Workspace Members & RBAC */}
      <Card className="border-border bg-card shadow-none">
        <CardHeader>
          <CardTitle className="text-sm font-semibold">
            Workspace Members &amp; RBAC
          </CardTitle>
          <CardDescription>
            Role matrix: owner (full + delete), admin (providers + members), operator (DNS + automation), viewer (read-only).
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {canManageMembers ? (
            <form
              onSubmit={(e) => void handleAddMember(e)}
              className="grid grid-cols-1 gap-3 rounded-md border border-border bg-muted/30 p-3 sm:grid-cols-12"
              noValidate
            >
              <Field className="sm:col-span-6">
                <FieldLabel htmlFor="invite-member-email">
                  Existing User Email
                </FieldLabel>
                <Input
                  id="invite-member-email"
                  type="email"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="teammate@company.com"
                />
              </Field>
              <Field className="sm:col-span-3">
                <FieldLabel htmlFor="invite-member-role">Role</FieldLabel>
                <Select
                  value={inviteRole}
                  onValueChange={(v) =>
                    setInviteRole(v as "admin" | "operator" | "viewer")
                  }
                >
                  <SelectTrigger id="invite-member-role" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="admin">Admin</SelectItem>
                      <SelectItem value="operator">Operator</SelectItem>
                      <SelectItem value="viewer">Viewer</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
              <div className="flex items-end sm:col-span-3">
                <Button
                  type="submit"
                  className="w-full"
                  disabled={isAddingMember}
                >
                  <UserPlusIcon className="size-4" aria-hidden="true" />
                  <span>{isAddingMember ? "Adding…" : "Add Member"}</span>
                </Button>
              </div>
              {memberError ? (
                <div className="sm:col-span-12">
                  <FieldError>{memberError}</FieldError>
                </div>
              ) : null}
            </form>
          ) : null}

          <div className="flex flex-col gap-2">
            {members.map((m) => (
              <div
                key={m.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border p-3 text-sm min-w-0"
              >
                <div className="flex flex-col min-w-0">
                  <span className="font-medium text-foreground">{m.name}</span>
                  <span className="text-xs text-muted-foreground break-all">
                    {m.email}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {m.role === "owner" || !canManageMembers ? (
                    <Badge variant="outline" className="capitalize">
                      {m.role}
                    </Badge>
                  ) : (
                    <>
                      <Select
                        value={m.role}
                        onValueChange={(v) =>
                          void handleRoleChange(
                            m.id,
                            v as "admin" | "operator" | "viewer",
                          )
                        }
                      >
                        <SelectTrigger
                          aria-label={`Role for ${m.email}`}
                          className="w-28"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            <SelectItem value="admin">Admin</SelectItem>
                            <SelectItem value="operator">Operator</SelectItem>
                            <SelectItem value="viewer">Viewer</SelectItem>
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="outline"
                        aria-label={`Remove ${m.email}`}
                        onClick={() => void handleRemoveMember(m.id)}
                      >
                        <Trash2Icon className="size-3.5 text-destructive" />
                      </Button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
