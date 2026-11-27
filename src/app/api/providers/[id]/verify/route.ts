import { NextRequest, NextResponse } from "next/server";
import { handleApiError, requireWorkspaceRole } from "@/lib/auth/session";
import { verifyStoredProviderConnection } from "@/lib/providers/connections";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireWorkspaceRole("provider:read", request.headers);
    const { id } = await context.params;
    const connection = await verifyStoredProviderConnection({
      workspaceId: ctx.workspace.id,
      connectionId: id,
      actorUserId: ctx.user.id,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });
    return NextResponse.json({ connection });
  } catch (error) {
    return handleApiError(error);
  }
}
