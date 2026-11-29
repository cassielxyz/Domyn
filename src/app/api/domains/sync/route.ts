import { NextRequest, NextResponse } from "next/server";
import { handleApiError, requireWorkspaceRole } from "@/lib/auth/session";
import {
  listWorkspaceDomains,
  syncWorkspaceInfrastructure,
} from "@/lib/sync/discovery";

export async function POST(request: NextRequest) {
  try {
    const ctx = await requireWorkspaceRole("domain:sync", request.headers);
    const result = await syncWorkspaceInfrastructure({
      workspaceId: ctx.workspace.id,
      actorUserId: ctx.user.id,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });
    const domains = await listWorkspaceDomains(ctx.workspace.id);
    return NextResponse.json({
      ...result,
      domains,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
