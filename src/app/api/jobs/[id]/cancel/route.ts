import { NextRequest, NextResponse } from "next/server";
import { handleApiError, requireWorkspaceRole } from "@/lib/auth/session";
import { cancelWorkspaceJob } from "@/lib/automation/engine";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireWorkspaceRole("automation:run", request.headers);
    const { id } = await context.params;
    const job = await cancelWorkspaceJob({
      workspaceId: ctx.workspace.id,
      jobId: id,
      actorUserId: ctx.user.id,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });
    return NextResponse.json({ job });
  } catch (error) {
    return handleApiError(error);
  }
}
