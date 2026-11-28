import { NextRequest, NextResponse } from "next/server";
import { handleApiError, requireWorkspaceRole } from "@/lib/auth/session";
import { attachSealedVaultCookie } from "@/lib/auth/vault-cookie";
import {
  connectProviderSchema,
  reconnectStoredProviderConnection,
} from "@/lib/providers/connections";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireWorkspaceRole("provider:manage", request.headers);
    const { id } = await context.params;
    const parsed = connectProviderSchema.parse(await request.json());

    const connection = await reconnectStoredProviderConnection({
      workspaceId: ctx.workspace.id,
      connectionId: id,
      actorUserId: ctx.user.id,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
      input: parsed,
    });
    const response = NextResponse.json({ connection });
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
