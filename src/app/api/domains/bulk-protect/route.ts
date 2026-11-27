import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { hasWorkspacePermission } from "@/lib/auth/rbac";
import {
  AuthzError,
  handleApiError,
  requireWorkspaceRole,
} from "@/lib/auth/session";
import { startBulkCloudflareProtectWorkflow } from "@/lib/automation/workflows/bulk-sync";

const bulkProtectSchema = z.object({
  domainIds: z.array(z.string().uuid()).min(1).max(50),
});

export async function POST(request: NextRequest) {
  try {
    const ctx = await requireWorkspaceRole("automation:run", request.headers);
    if (!hasWorkspacePermission(ctx.role, "domain:mutate_dns")) {
      throw new AuthzError(403, "Insufficient permissions to mutate DNS.");
    }

    const parsed = bulkProtectSchema.parse(await request.json());
    const result = await startBulkCloudflareProtectWorkflow({
      workspaceId: ctx.workspace.id,
      domainIds: parsed.domainIds,
      actorUserId: ctx.user.id,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });

    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
