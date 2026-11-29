import { NextRequest, NextResponse } from "next/server";
import { handleApiError, requireWorkspaceRole } from "@/lib/auth/session";
import { listWorkspaceVercelProjects } from "@/lib/automation/workflows/vercel-attach";
import { ensureWorkspaceDomainsHydrated } from "@/lib/sync/discovery";

export async function GET(request: NextRequest) {
  try {
    const ctx = await requireWorkspaceRole("domain:read", request.headers);
    await ensureWorkspaceDomainsHydrated({
      workspaceId: ctx.workspace.id,
      actorUserId: ctx.user.id,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });
    const refresh = request.nextUrl.searchParams.get("refresh") === "1";
    const result = await listWorkspaceVercelProjects(ctx.workspace.id, {
      refresh,
    });
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
