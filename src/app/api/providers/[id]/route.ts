import { NextRequest, NextResponse } from "next/server";
import { handleApiError, requireWorkspaceRole } from "@/lib/auth/session";
import { disconnectWorkspaceProvider } from "@/lib/providers/connections";

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireWorkspaceRole("provider:manage", request.headers);
    const { id } = await context.params;
    await disconnectWorkspaceProvider({
      workspaceId: ctx.workspace.id,
      connectionId: id,
      actorUserId: ctx.user.id,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
