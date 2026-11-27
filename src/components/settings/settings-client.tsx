"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  KeyRoundIcon,
  ShieldCheckIcon,
  Trash2Icon,
  UserPlusIcon,
} from "lucide-react";
import { toast } from "sonner";
import { authClient } from "@/lib/auth/auth-client";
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

export interface WorkspaceMemberItem {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: string;
  createdAt: string;
}

export function SettingsClient({
  workspaceName,
  workspaceSlug,
  currentUserRole,
  canManageMembers,
  initialTwoFactorEnabled,
  initialMembers,
}: {
  workspaceName: string;
  workspaceSlug: string;
  currentUserRole: string;
  canManageMembers: boolean;
  initialTwoFactorEnabled: boolean;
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

  // TOTP 2FA state
  const [twoFactorEnabled, setTwoFactorEnabled] = React.useState(
    initialTwoFactorEnabled,
  );
  const [passwordFor2Fa, setPasswordFor2Fa] = React.useState("");
  const [totpSetupUri, setTotpSetupUri] = React.useState<string | null>(null);
  const [backupCodes, setBackupCodes] = React.useState<string[]>([]);
  const [verifyCode, setVerifyCode] = React.useState("");
  const [twoFaError, setTwoFaError] = React.useState<string | null>(null);
  const [isBusy2Fa, setIsBusy2Fa] = React.useState(false);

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

  async function handleEnable2Fa(e: React.FormEvent) {
    e.preventDefault();
    setTwoFaError(null);
    if (!passwordFor2Fa) {
      setTwoFaError("Enter your account password to enroll TOTP 2FA.");
      return;
    }
    setIsBusy2Fa(true);
    try {
      const res = await authClient.twoFactor.enable({
        password: passwordFor2Fa,
      });
      if (res.error || !res.data) {
        setTwoFaError(res.error?.message ?? "Unable to initialize 2FA setup.");
        return;
      }
      if ("totpURI" in res.data) {
        setTotpSetupUri(res.data.totpURI);
        setBackupCodes(res.data.backupCodes ?? []);
      } else {
        setTwoFaError("Unexpected two-factor setup response.");
        return;
      }
      toast.info("Enter a 6-digit code from your authenticator app to confirm.");
    } finally {
      setIsBusy2Fa(false);
    }
  }

  async function handleVerifyTotpEnrollment(e: React.FormEvent) {
    e.preventDefault();
    setTwoFaError(null);
    if (!/^\d{6}$/.test(verifyCode.trim())) {
      setTwoFaError("Enter the 6-digit code from your authenticator app.");
      return;
    }
    setIsBusy2Fa(true);
    try {
      const res = await authClient.twoFactor.verifyTotp({
        code: verifyCode.trim(),
      });
      if (res.error) {
        setTwoFaError(res.error.message ?? "Invalid authenticator code.");
        return;
      }
      setTwoFactorEnabled(true);
      setTotpSetupUri(null);
      setPasswordFor2Fa("");
      setVerifyCode("");
      toast.success("Two-factor authentication is now enabled.");
      router.refresh();
    } finally {
      setIsBusy2Fa(false);
    }
  }

  async function handleDisable2Fa(e: React.FormEvent) {
    e.preventDefault();
    setTwoFaError(null);
    if (!passwordFor2Fa) {
      setTwoFaError("Enter your current password to disable 2FA.");
      return;
    }
    setIsBusy2Fa(true);
    try {
      const res = await authClient.twoFactor.disable({
        password: passwordFor2Fa,
      });
      if (res.error) {
        setTwoFaError(res.error.message ?? "Unable to disable 2FA.");
        return;
      }
      setTwoFactorEnabled(false);
      setBackupCodes([]);
      setPasswordFor2Fa("");
      toast.success("Two-factor authentication disabled.");
      router.refresh();
    } finally {
      setIsBusy2Fa(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1 border-b border-border pb-5">
        <h1 className="text-2xl font-semibold tracking-tight">
          Workspace & Security
        </h1>
        <p className="text-sm text-muted-foreground">
          Manage workspace members, RBAC roles, two-factor authentication, and server-side encryption policy.
        </p>
      </div>

      {/* Overview Cards */}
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

      {/* Workspace Members & RBAC */}
      <Card className="border-border bg-card shadow-none">
        <CardHeader>
          <CardTitle className="text-sm font-semibold">
            Workspace Members & RBAC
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

      {/* Two-Factor Authentication */}
      <Card className="border-border bg-card shadow-none">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                <KeyRoundIcon className="size-4" aria-hidden="true" />
                <span>Two-Factor Authentication (TOTP)</span>
              </CardTitle>
              <CardDescription>
                Protect workspace sessions and nameserver approvals with authenticator app verification.
              </CardDescription>
            </div>
            <Badge
              variant="outline"
              className={
                twoFactorEnabled
                  ? "border-[var(--status-success-border)] bg-[var(--status-success-bg)] text-[var(--status-success-fg)]"
                  : ""
              }
            >
              {twoFactorEnabled ? "Enabled" : "Not Enabled"}
            </Badge>
          </div>
        </CardHeader>

        <CardContent className="flex flex-col gap-4">
          {twoFactorEnabled ? (
            <form
              onSubmit={(e) => void handleDisable2Fa(e)}
              className="flex flex-col gap-3 max-w-md"
              noValidate
            >
              <Alert>
                <ShieldCheckIcon className="size-4" />
                <AlertTitle>TOTP 2FA Active</AlertTitle>
                <AlertDescription className="text-xs">
                  Your account requires a TOTP code upon new password logins.
                </AlertDescription>
              </Alert>
              <Field>
                <FieldLabel htmlFor="disable-2fa-pass">Current Password</FieldLabel>
                <Input
                  id="disable-2fa-pass"
                  type="password"
                  value={passwordFor2Fa}
                  onChange={(e) => setPasswordFor2Fa(e.target.value)}
                  placeholder="Enter password to disable 2FA"
                />
              </Field>
              {twoFaError ? <FieldError>{twoFaError}</FieldError> : null}
              <div>
                <Button type="submit" variant="outline" disabled={isBusy2Fa}>
                  Disable 2FA
                </Button>
              </div>
            </form>
          ) : totpSetupUri ? (
            <form
              onSubmit={(e) => void handleVerifyTotpEnrollment(e)}
              className="flex flex-col gap-3 max-w-lg"
              noValidate
            >
              <div className="rounded-md border border-border bg-muted/30 p-3 text-xs">
                <span className="font-medium text-foreground block mb-1">
                  Authenticator Provisioning URI (add to 1Password / Google Authenticator):
                </span>
                <code className="block font-mono break-all text-muted-foreground">
                  {totpSetupUri}
                </code>
              </div>
              {backupCodes.length > 0 ? (
                <div className="rounded-md border border-border bg-card p-3 text-xs">
                  <span className="font-medium text-foreground block mb-1">
                    Recovery Backup Codes (store safely offline):
                  </span>
                  <div className="grid grid-cols-2 gap-1 font-mono text-muted-foreground">
                    {backupCodes.map((c) => (
                      <span key={c}>{c}</span>
                    ))}
                  </div>
                </div>
              ) : null}
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="totp-verify-code">
                    6-Digit Authenticator Code
                  </FieldLabel>
                  <Input
                    id="totp-verify-code"
                    value={verifyCode}
                    onChange={(e) => setVerifyCode(e.target.value)}
                    placeholder="123456"
                    className="font-mono max-w-44"
                  />
                </Field>
              </FieldGroup>
              {twoFaError ? <FieldError>{twoFaError}</FieldError> : null}
              <div className="flex gap-2">
                <Button type="submit" disabled={isBusy2Fa}>
                  Confirm & Enable 2FA
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setTotpSetupUri(null)}
                >
                  Cancel
                </Button>
              </div>
            </form>
          ) : (
            <form
              onSubmit={(e) => void handleEnable2Fa(e)}
              className="flex flex-col gap-3 max-w-md"
              noValidate
            >
              <Field>
                <FieldLabel htmlFor="enable-2fa-pass">
                  Confirm Password to Enable TOTP 2FA
                </FieldLabel>
                <Input
                  id="enable-2fa-pass"
                  type="password"
                  value={passwordFor2Fa}
                  onChange={(e) => setPasswordFor2Fa(e.target.value)}
                  placeholder="Account password…"
                />
                <FieldDescription>
                  Generates an authenticator URI and single-use backup codes.
                </FieldDescription>
              </Field>
              {twoFaError ? <FieldError>{twoFaError}</FieldError> : null}
              <div>
                <Button type="submit" disabled={isBusy2Fa}>
                  {isBusy2Fa ? "Initializing…" : "Enable TOTP 2FA"}
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
