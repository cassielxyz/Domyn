import { NextRequest, NextResponse } from "next/server";
import { handleApiError, requireWorkspaceRole } from "@/lib/auth/session";
import {
  deleteWorkspaceDomain,
  ensureWorkspaceDomainsHydrated,
  getWorkspaceDomainDetail,
} from "@/lib/sync/discovery";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireWorkspaceRole("domain:read", request.headers);
    const { id } = await context.params;

    await ensureWorkspaceDomainsHydrated({
      workspaceId: ctx.workspace.id,
      actorUserId: ctx.user.id,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });

    const domain = await getWorkspaceDomainDetail(ctx.workspace.id, id);
    if (!domain) {
      return NextResponse.json({ error: "Domain not found." }, { status: 404 });
    }
    return NextResponse.json({ domain });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireWorkspaceRole("domain:sync", request.headers);
    const { id } = await context.params;
    const result = await deleteWorkspaceDomain({
      workspaceId: ctx.workspace.id,
      domainId: id,
      actorUserId: ctx.user.id,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return handleApiError(error);
  }
}
