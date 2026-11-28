"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  ShieldCheckIcon,
  Trash2Icon,
  UserPlusIcon,
} from "lucide-react";
import { toast } from "sonner";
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

export function SettingsClient({
  workspaceName,
  workspaceSlug,
  currentUserRole,
  canManageMembers,
  initialMembers,
}: {
  workspaceName: string;
  workspaceSlug: string;
  currentUserRole: string;
  canManageMembers: boolean;
  initialTwoFactorEnabled?: boolean;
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

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1 border-b border-border pb-5">
        <h1 className="text-2xl font-semibold tracking-tight">
          Workspace & Security
        </h1>
        <p className="text-sm text-muted-foreground">
          Manage workspace members, RBAC permissions, signed session protection, and server-side credential encryption.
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

      {/* Session & Isolation Policy */}
      <Alert>
        <ShieldCheckIcon className="size-4" />
        <AlertTitle>Direct Workspace Session Active</AlertTitle>
        <AlertDescription className="text-xs">
          Domyn enters directly into your signed `HttpOnly` (`SameSite=Lax`, HMAC-SHA256) workspace without separate password registration, while verifying server-side RBAC, CSRF `Origin` checks, and AAD-bound provider credential encryption on every API call.
        </AlertDescription>
      </Alert>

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
    </div>
  );
}
