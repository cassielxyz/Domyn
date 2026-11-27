import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { member, organization, session as sessionTable } from "@/db/schema";
import { handleApiError, requireWorkspaceRole } from "@/lib/auth/session";
import { recordAuditEvent } from "@/lib/automation/audit";

const createWorkspaceSchema = z.object({
  name: z.string().trim().min(2).max(60),
});

const switchWorkspaceSchema = z.object({
  workspaceId: z.string().trim().min(1),
});

export async function GET(request: NextRequest) {
  try {
    const ctx = await requireWorkspaceRole("workspace:read", request.headers);
    return NextResponse.json({
      activeWorkspace: ctx.workspace,
      workspaces: ctx.workspaces,
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const ctx = await requireWorkspaceRole("workspace:read", request.headers);
    const body = createWorkspaceSchema.parse(await request.json());

    const db = await getDb();
    const orgId = crypto.randomUUID();
    const slugBase = body.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 32);
    const slug = `${slugBase || "workspace"}-${crypto.randomBytes(3).toString("hex")}`;

    await db.insert(organization).values({
      id: orgId,
      name: body.name,
      slug,
    });
    await db.insert(member).values({
      id: crypto.randomUUID(),
      organizationId: orgId,
      userId: ctx.user.id,
      role: "owner",
    });
    await db
      .update(sessionTable)
      .set({ activeOrganizationId: orgId })
      .where(and(eq(sessionTable.id, ctx.sessionId), eq(sessionTable.userId, ctx.user.id)));

    await recordAuditEvent({
      workspaceId: orgId,
      actorUserId: ctx.user.id,
      action: "workspace.created",
      resourceType: "workspace",
      resourceId: orgId,
      outcome: "success",
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
      metadata: { name: body.name },
    });

    return NextResponse.json(
      { workspace: { id: orgId, name: body.name, slug, role: "owner" } },
      { status: 201 },
    );
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const ctx = await requireWorkspaceRole("workspace:read", request.headers);
    const body = switchWorkspaceSchema.parse(await request.json());

    const target = ctx.workspaces.find((w) => w.id === body.workspaceId);
    if (!target) {
      return NextResponse.json({ error: "Workspace not found." }, { status: 403 });
    }

    const db = await getDb();
    await db
      .update(sessionTable)
      .set({ activeOrganizationId: target.id })
      .where(and(eq(sessionTable.id, ctx.sessionId), eq(sessionTable.userId, ctx.user.id)));

    return NextResponse.json({ activeWorkspace: target });
  } catch (error) {
    return handleApiError(error);
  }
}
