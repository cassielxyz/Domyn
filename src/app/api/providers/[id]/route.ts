import { NextRequest, NextResponse } from "next/server";
import { handleApiError, requireWorkspaceRole } from "@/lib/auth/session";
import { attachSealedVaultCookie } from "@/lib/auth/vault-cookie";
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
    const response = NextResponse.json({ ok: true });
    await attachSealedVaultCookie(
      response,
      ctx.workspace.id,
      request.nextUrl.protocol === "https:",
    );
    return response;
  } catch (error) {
    return handleApiError(error);
  }
}
