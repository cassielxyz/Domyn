import crypto from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { member, user } from "@/db/schema";
import { recordAuditEvent } from "@/lib/automation/audit";
import {
  AuthzError,
  handleApiError,
  requireWorkspaceRole,
} from "@/lib/auth/session";

const addMemberSchema = z.object({
  email: z.string().trim().email("Valid user email is required."),
  role: z.enum(["admin", "operator", "viewer"]),
});

const patchMemberSchema = z.object({
  memberId: z.string().min(1),
  role: z.enum(["admin", "operator", "viewer"]),
});

const deleteMemberSchema = z.object({
  memberId: z.string().min(1),
});

export async function GET(request: NextRequest) {
  try {
    const ctx = await requireWorkspaceRole("workspace:read", request.headers);
    const db = await getDb();
    const rows = await db
      .select({
        id: member.id,
        userId: member.userId,
        role: member.role,
        createdAt: member.createdAt,
        name: user.name,
        email: user.email,
      })
      .from(member)
      .innerJoin(user, eq(member.userId, user.id))
      .where(eq(member.organizationId, ctx.workspace.id))
      .orderBy(asc(member.createdAt));

    return NextResponse.json({
      members: rows.map((r) => ({
        id: r.id,
        userId: r.userId,
        name: r.name,
        email: r.email,
        role: r.role,
        createdAt: r.createdAt.toISOString(),
      })),
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const ctx = await requireWorkspaceRole(
      "workspace:manage_members",
      request.headers,
    );
    const parsed = addMemberSchema.parse(await request.json());
    const db = await getDb();

    const [targetUser] = await db
      .select()
      .from(user)
      .where(eq(user.email, parsed.email.toLowerCase()))
      .limit(1);

    if (!targetUser) {
      throw new AuthzError(
        400,
        "No registered user found with that email address. Ask them to sign up first.",
      );
    }

    const [existing] = await db
      .select()
      .from(member)
      .where(
        and(
          eq(member.organizationId, ctx.workspace.id),
          eq(member.userId, targetUser.id),
        ),
      )
      .limit(1);
    if (existing) {
      throw new AuthzError(400, "User already belongs to this workspace.");
    }

    const newId = crypto.randomUUID();
    await db.insert(member).values({
      id: newId,
      organizationId: ctx.workspace.id,
      userId: targetUser.id,
      role: parsed.role,
    });

    await recordAuditEvent({
      workspaceId: ctx.workspace.id,
      actorUserId: ctx.user.id,
      action: "workspace.member_added",
      resourceType: "member",
      resourceId: targetUser.email,
      outcome: "success",
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
      metadata: { role: parsed.role },
    });

    return NextResponse.json(
      {
        member: {
          id: newId,
          userId: targetUser.id,
          name: targetUser.name,
          email: targetUser.email,
          role: parsed.role,
          createdAt: new Date().toISOString(),
        },
      },
      { status: 201 },
    );
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const ctx = await requireWorkspaceRole(
      "workspace:manage_members",
      request.headers,
    );
    const parsed = patchMemberSchema.parse(await request.json());
    const db = await getDb();

    const [target] = await db
      .select()
      .from(member)
      .where(
        and(
          eq(member.id, parsed.memberId),
          eq(member.organizationId, ctx.workspace.id),
        ),
      )
      .limit(1);
    if (!target) {
      throw new AuthzError(404, "Workspace member not found.");
    }
    if (target.role === "owner") {
      throw new AuthzError(400, "Owner role cannot be downgraded.");
    }

    await db
      .update(member)
      .set({ role: parsed.role })
      .where(eq(member.id, target.id));

    await recordAuditEvent({
      workspaceId: ctx.workspace.id,
      actorUserId: ctx.user.id,
      action: "workspace.member_role_updated",
      resourceType: "member",
      resourceId: target.id,
      outcome: "success",
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
      metadata: { previousRole: target.role, nextRole: parsed.role },
    });

    return NextResponse.json({ updated: true, role: parsed.role });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const ctx = await requireWorkspaceRole(
      "workspace:manage_members",
      request.headers,
    );
    const parsed = deleteMemberSchema.parse(await request.json());
    const db = await getDb();

    const [target] = await db
      .select()
      .from(member)
      .where(
        and(
          eq(member.id, parsed.memberId),
          eq(member.organizationId, ctx.workspace.id),
        ),
      )
      .limit(1);
    if (!target) {
      throw new AuthzError(404, "Workspace member not found.");
    }
    if (target.role === "owner") {
      throw new AuthzError(400, "Workspace owner cannot be removed.");
    }

    await db.delete(member).where(eq(member.id, target.id));

    await recordAuditEvent({
      workspaceId: ctx.workspace.id,
      actorUserId: ctx.user.id,
      action: "workspace.member_removed",
      resourceType: "member",
      resourceId: target.id,
      outcome: "success",
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });

    return NextResponse.json({ removed: true });
  } catch (error) {
    return handleApiError(error);
  }
}
