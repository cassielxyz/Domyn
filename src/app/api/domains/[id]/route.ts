import { NextRequest, NextResponse } from "next/server";
import { handleApiError, requireWorkspaceRole } from "@/lib/auth/session";
import { getWorkspaceDomainDetail } from "@/lib/sync/discovery";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireWorkspaceRole("domain:read", request.headers);
    const { id } = await context.params;
    const domain = await getWorkspaceDomainDetail(ctx.workspace.id, id);
    if (!domain) {
      return NextResponse.json({ error: "Domain not found." }, { status: 404 });
    }
    return NextResponse.json({ domain });
  } catch (error) {
    return handleApiError(error);
  }
}
