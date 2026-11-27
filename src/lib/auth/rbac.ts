import type { WorkspaceRole } from "@/db/schema";

export type DomynPermission =
  | "workspace:read"
  | "workspace:manage_members"
  | "workspace:delete"
  | "provider:read"
  | "provider:manage"
  | "domain:read"
  | "domain:sync"
  | "domain:mutate_dns"
  | "domain:approve_nameservers"
  | "automation:run"
  | "subdomain:manage"
  | "audit:read";

const ROLE_PERMISSIONS: Record<WorkspaceRole, ReadonlySet<DomynPermission>> = {
  viewer: new Set<DomynPermission>([
    "workspace:read",
    "provider:read",
    "domain:read",
    "domain:sync",
    "audit:read",
  ]),
  operator: new Set<DomynPermission>([
    "workspace:read",
    "provider:read",
    "domain:read",
    "domain:sync",
    "domain:mutate_dns",
    "domain:approve_nameservers",
    "automation:run",
    "subdomain:manage",
    "audit:read",
  ]),
  admin: new Set<DomynPermission>([
    "workspace:read",
    "workspace:manage_members",
    "provider:read",
    "provider:manage",
    "domain:read",
    "domain:sync",
    "domain:mutate_dns",
    "domain:approve_nameservers",
    "automation:run",
    "subdomain:manage",
    "audit:read",
  ]),
  owner: new Set<DomynPermission>([
    "workspace:read",
    "workspace:manage_members",
    "workspace:delete",
    "provider:read",
    "provider:manage",
    "domain:read",
    "domain:sync",
    "domain:mutate_dns",
    "domain:approve_nameservers",
    "automation:run",
    "subdomain:manage",
    "audit:read",
  ]),
};

export function normalizeWorkspaceRole(rawRole: string | null | undefined): WorkspaceRole {
  const lower = (rawRole ?? "").toLowerCase();
  if (lower === "owner" || lower === "admin" || lower === "operator" || lower === "viewer") {
    return lower;
  }
  if (lower === "member") {
    return "operator";
  }
  return "viewer";
}

export function hasWorkspacePermission(
  role: WorkspaceRole,
  permission: DomynPermission,
): boolean {
  return ROLE_PERMISSIONS[role].has(permission);
}
