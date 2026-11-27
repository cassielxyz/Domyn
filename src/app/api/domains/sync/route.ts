import { NextRequest, NextResponse } from "next/server";
import { handleApiError, requireWorkspaceRole } from "@/lib/auth/session";
import { syncWorkspaceInfrastructure } from "@/lib/sync/discovery";

export async function POST(request: NextRequest) {
  try {
    const ctx = await requireWorkspaceRole("domain:sync", request.headers);
    const result = await syncWorkspaceInfrastructure({
      workspaceId: ctx.workspace.id,
      actorUserId: ctx.user.id,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
