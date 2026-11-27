import crypto from "node:crypto";
import { headers } from "next/headers";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { getDb } from "@/db";
import { member, organization, session as sessionTable, type WorkspaceRole } from "@/db/schema";
import { getAuth } from "./auth";
import {
  hasWorkspacePermission,
  normalizeWorkspaceRole,
  type DomynPermission,
} from "./rbac";
import { recordAuditEvent } from "@/lib/automation/audit";

export class AuthzError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface WorkspaceMembershipSummary {
  id: string;
  name: string;
  slug: string;
  role: WorkspaceRole;
}

export interface AuthenticatedContext {
  user: {
    id: string;
    name: string;
    email: string;
    twoFactorEnabled: boolean;
  };
  sessionId: string;
  workspace: WorkspaceMembershipSummary;
  workspaces: WorkspaceMembershipSummary[];
  role: WorkspaceRole;
  ipAddress: string | null;
  userAgent: string | null;
}

function extractClientIp(hdrs: Headers): string | null {
  const forwarded = hdrs.get("x-forwarded-for");
  if (forwarded) {
    return forwarded.split(",")[0]?.trim() ?? null;
  }
  return hdrs.get("x-real-ip");
}

async function ensureUserWorkspace(
  userId: string,
  userName: string,
  activeOrganizationId: string | null | undefined,
): Promise<{
  active: WorkspaceMembershipSummary;
  all: WorkspaceMembershipSummary[];
}> {
  const db = await getDb();

  let rows = await db
    .select({
      id: organization.id,
      name: organization.name,
      slug: organization.slug,
      role: member.role,
    })
    .from(member)
    .innerJoin(organization, eq(member.organizationId, organization.id))
    .where(eq(member.userId, userId));

  if (rows.length === 0) {
    const orgId = crypto.randomUUID();
    const memberId = crypto.randomUUID();
    const firstWord = userName.trim().split(/\s+/)[0] || "Personal";
    const safeSlug = `ws-${crypto.randomBytes(5).toString("hex")}`;
    const orgName = `${firstWord}'s Workspace`;

    await db.insert(organization).values({
      id: orgId,
      name: orgName,
      slug: safeSlug,
    });
    await db.insert(member).values({
      id: memberId,
      organizationId: orgId,
      userId,
      role: "owner",
    });

    rows = [{ id: orgId, name: orgName, slug: safeSlug, role: "owner" }];
  }

  const all: WorkspaceMembershipSummary[] = rows.map((r) => ({
    id: r.id,
    name: r.name,
    slug: r.slug,
    role: normalizeWorkspaceRole(r.role),
  }));

  const matched = activeOrganizationId
    ? all.find((w) => w.id === activeOrganizationId)
    : undefined;

  const active =
    matched ??
    all.find((w) => w.role === "owner") ??
    all[0]!;

  return { active, all };
}

/**
 * ASVS 8.2.1 / 8.4.1: Verifies authenticated session, active workspace membership,
 * and RBAC permission strictly server-side before any data read or mutation.
 */
export async function getAuthenticatedContext(
  requestHeaders?: Headers,
): Promise<AuthenticatedContext | null> {
  const hdrs = requestHeaders ?? (await headers());
  const auth = await getAuth();
  const result = await auth.api.getSession({ headers: hdrs });

  if (!result || !result.user || !result.session) {
    return null;
  }

  const activeOrgId = (result.session as { activeOrganizationId?: string | null })
    .activeOrganizationId;

  const { active, all } = await ensureUserWorkspace(
    result.user.id,
    result.user.name,
    activeOrgId,
  );

  if (activeOrgId !== active.id) {
    const db = await getDb();
    await db
      .update(sessionTable)
      .set({ activeOrganizationId: active.id })
      .where(and(eq(sessionTable.id, result.session.id), eq(sessionTable.userId, result.user.id)));
  }

  return {
    user: {
      id: result.user.id,
      name: result.user.name,
      email: result.user.email,
      twoFactorEnabled: Boolean(
        (result.user as { twoFactorEnabled?: boolean | null }).twoFactorEnabled,
      ),
    },
    sessionId: result.session.id,
    workspace: active,
    workspaces: all,
    role: active.role,
    ipAddress: extractClientIp(hdrs),
    userAgent: hdrs.get("user-agent"),
  };
}

function assertSameOriginIfPresent(
  hdrs: Headers,
): void {
  const originHeader = hdrs.get("origin");
  if (!originHeader) return;

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(originHeader);
  } catch {
    throw new AuthzError(403, "Malformed request origin.");
  }

  const allowedOrigins = new Set<string>();
  const appUrl = process.env.BETTER_AUTH_URL ?? process.env.NEXT_PUBLIC_APP_URL;
  if (appUrl) {
    try {
      allowedOrigins.add(new URL(appUrl).origin);
    } catch {
      // ignore malformed env
    }
  }
  const rawHost = (hdrs.get("x-forwarded-host") ?? hdrs.get("host"))
    ?.split(",")[0]
    ?.trim();
  const rawProto = (
    hdrs.get("x-forwarded-proto") ??
    (appUrl?.startsWith("https://") ? "https" : "http")
  )
    .split(",")[0]
    ?.trim();
  if (rawHost && rawProto) {
    allowedOrigins.add(`${rawProto}://${rawHost}`);
  }

  if (!allowedOrigins.has(parsedOrigin.origin)) {
    throw new AuthzError(403, "Cross-origin state-changing request rejected.");
  }
}

export async function requireWorkspaceRole(
  permission: DomynPermission,
  requestHeaders?: Headers,
  requestedWorkspaceId?: string,
): Promise<AuthenticatedContext> {
  if (requestHeaders) {
    try {
      assertSameOriginIfPresent(requestHeaders);
    } catch (err) {
      if (err instanceof AuthzError) {
        const ctxMaybe = await getAuthenticatedContext(requestHeaders).catch(() => null);
        if (ctxMaybe) {
          await recordAuditEvent({
            workspaceId: ctxMaybe.workspace.id,
            actorUserId: ctxMaybe.user.id,
            action: "authz.cross_origin_denied",
            resourceType: "origin",
            resourceId: requestHeaders.get("origin"),
            outcome: "denied",
            ipAddress: ctxMaybe.ipAddress,
            userAgent: ctxMaybe.userAgent,
          });
        }
      }
      throw err;
    }
  }
  const ctx = await getAuthenticatedContext(requestHeaders);
  if (!ctx) {
    throw new AuthzError(401, "Authentication required.");
  }

  let effectiveCtx = ctx;
  if (requestedWorkspaceId && requestedWorkspaceId !== ctx.workspace.id) {
    const target = ctx.workspaces.find((w) => w.id === requestedWorkspaceId);
    if (!target) {
      await recordAuditEvent({
        workspaceId: ctx.workspace.id,
        actorUserId: ctx.user.id,
        action: "authz.cross_tenant_denied",
        resourceType: "workspace",
        resourceId: requestedWorkspaceId,
        outcome: "denied",
        ipAddress: ctx.ipAddress,
        userAgent: ctx.userAgent,
      });
      throw new AuthzError(403, "Access to requested workspace is denied.");
    }
    effectiveCtx = {
      ...ctx,
      workspace: target,
      role: target.role,
    };
  }

  if (!hasWorkspacePermission(effectiveCtx.role, permission)) {
    await recordAuditEvent({
      workspaceId: effectiveCtx.workspace.id,
      actorUserId: effectiveCtx.user.id,
      action: "authz.permission_denied",
      resourceType: "permission",
      resourceId: permission,
      outcome: "denied",
      ipAddress: effectiveCtx.ipAddress,
      userAgent: effectiveCtx.userAgent,
      metadata: { role: effectiveCtx.role },
    });
    throw new AuthzError(403, `Insufficient workspace permissions for ${permission}.`);
  }

  return effectiveCtx;
}

export function handleApiError(error: unknown): NextResponse {
  if (error instanceof AuthzError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  if (error instanceof ZodError) {
    const firstIssue = error.issues[0];
    return NextResponse.json(
      { error: firstIssue?.message ?? "Invalid request payload." },
      { status: 400 },
    );
  }
  const message =
    error instanceof Error ? error.message : "Unexpected server error.";
  const isValidation =
    message.includes("Invalid") ||
    message.includes("required") ||
    message.includes("must be") ||
    message.includes("blocked") ||
    message.includes("Duplicate") ||
    message.includes("already exists") ||
    message.includes("conflicts") ||
    message.includes("reserved") ||
    message.includes("not found") ||
    message.includes("cannot");

  return NextResponse.json(
    { error: isValidation ? message : "Request could not be processed." },
    { status: isValidation ? 400 : 500 },
  );
}
