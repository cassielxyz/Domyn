import { NextRequest, NextResponse } from "next/server";
import { handleApiError, requireWorkspaceRole } from "@/lib/auth/session";
import { listWorkspaceJobs } from "@/lib/automation/engine";

export async function GET(request: NextRequest) {
  try {
    const ctx = await requireWorkspaceRole("domain:read", request.headers);
    const { searchParams } = request.nextUrl;
    const domainId = searchParams.get("domainId") ?? undefined;
    const state = searchParams.get("state") ?? undefined;

    const jobs = await listWorkspaceJobs(ctx.workspace.id, {
      domainId,
      state,
    });

    return NextResponse.json({ jobs });
  } catch (error) {
    return handleApiError(error);
  }
}
