import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, requireWorkspaceRole } from "@/lib/auth/session";
import {
  deleteSubdomainWorkflow,
  reassignSubdomainWorkflow,
} from "@/lib/automation/workflows/subdomain-provision";

const patchSubdomainSchema = z.object({
  vercelProjectId: z.string().uuid().nullable().optional(),
  targetType: z.enum(["CNAME", "A", "AAAA"]).optional(),
  targetValue: z.string().trim().optional(),
  proxied: z.boolean().optional(),
});

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireWorkspaceRole("subdomain:manage", request.headers);
    const { id } = await context.params;
    const parsed = patchSubdomainSchema.parse(await request.json());

    const subdomain = await reassignSubdomainWorkflow({
      workspaceId: ctx.workspace.id,
      subdomainId: id,
      vercelProjectId: parsed.vercelProjectId ?? null,
      targetType: parsed.targetType,
      targetValue: parsed.targetValue,
      proxied: parsed.proxied,
      actorUserId: ctx.user.id,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });

    return NextResponse.json({ subdomain });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireWorkspaceRole("subdomain:manage", request.headers);
    const { id } = await context.params;

    await deleteSubdomainWorkflow({
      workspaceId: ctx.workspace.id,
      subdomainId: id,
      actorUserId: ctx.user.id,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });

    return NextResponse.json({ deleted: true });
  } catch (error) {
    return handleApiError(error);
  }
}
