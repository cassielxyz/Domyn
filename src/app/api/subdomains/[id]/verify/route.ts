import { NextRequest, NextResponse } from "next/server";
import { handleApiError, requireWorkspaceRole } from "@/lib/auth/session";
import { verifySubdomainWorkflow } from "@/lib/automation/workflows/subdomain-provision";
import { ensureWorkspaceDomainsHydrated } from "@/lib/sync/discovery";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireWorkspaceRole("subdomain:manage", request.headers);
    const { id } = await context.params;

    await ensureWorkspaceDomainsHydrated({
      workspaceId: ctx.workspace.id,
      actorUserId: ctx.user.id,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });

    const subdomain = await verifySubdomainWorkflow({
      workspaceId: ctx.workspace.id,
      subdomainId: id,
    });

    return NextResponse.json({ subdomain });
  } catch (error) {
    return handleApiError(error);
  }
}
