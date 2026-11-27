import { NextRequest, NextResponse } from "next/server";
import { handleApiError, requireWorkspaceRole } from "@/lib/auth/session";
import { listWorkspaceConnections } from "@/lib/providers/connections";
import { PROVIDER_CATALOG } from "@/lib/providers/metadata";

export async function GET(request: NextRequest) {
  try {
    const ctx = await requireWorkspaceRole("provider:read", request.headers);
    const connections = await listWorkspaceConnections(ctx.workspace.id);
    return NextResponse.json({
      connections,
      catalog: PROVIDER_CATALOG,
      egressIpv4Hint: process.env.DOMYN_EGRESS_IPV4 ?? null,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
