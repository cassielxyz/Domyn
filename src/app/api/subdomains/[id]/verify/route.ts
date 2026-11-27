import { NextRequest, NextResponse } from "next/server";
import { handleApiError, requireWorkspaceRole } from "@/lib/auth/session";
import { verifySubdomainWorkflow } from "@/lib/automation/workflows/subdomain-provision";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireWorkspaceRole("subdomain:manage", request.headers);
    const { id } = await context.params;

    const subdomain = await verifySubdomainWorkflow({
      workspaceId: ctx.workspace.id,
      subdomainId: id,
    });

    return NextResponse.json({ subdomain });
  } catch (error) {
    return handleApiError(error);
  }
}
