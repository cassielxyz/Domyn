import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { hasWorkspacePermission } from "@/lib/auth/rbac";
import {
  AuthzError,
  handleApiError,
  requireWorkspaceRole,
} from "@/lib/auth/session";
import { startCloudflareProtectionJob } from "@/lib/automation/workflows/cloudflare-protect";
import { ensureWorkspaceDomainsHydrated } from "@/lib/sync/discovery";

const protectSchema = z
  .object({
    preferredSslMode: z.enum(["full", "strict"]).optional(),
    autoApprove: z.boolean().optional(),
  })
  .optional();

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireWorkspaceRole("automation:run", request.headers);
    if (!hasWorkspacePermission(ctx.role, "domain:mutate_dns")) {
      throw new AuthzError(403, "Insufficient permissions to mutate DNS.");
    }
    const { id } = await context.params;
    const rawBody = await request.text();
    const parsed = protectSchema.parse(rawBody ? JSON.parse(rawBody) : undefined);

    await ensureWorkspaceDomainsHydrated({
      workspaceId: ctx.workspace.id,
      actorUserId: ctx.user.id,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });

    const job = await startCloudflareProtectionJob({
      workspaceId: ctx.workspace.id,
      domainId: id,
      actorUserId: ctx.user.id,
      preferredSslMode: parsed?.preferredSslMode ?? "full",
      autoApprove: parsed?.autoApprove ?? false,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });

    return NextResponse.json({ job }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
