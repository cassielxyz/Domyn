import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, requireWorkspaceRole } from "@/lib/auth/session";
import { listWorkspaceConnections } from "@/lib/providers/connections";
import {
  addManualDomainToWorkspace,
  listWorkspaceDomains,
  syncWorkspaceInfrastructure,
} from "@/lib/sync/discovery";

const addDomainSchema = z.object({
  fqdn: z.string().trim().min(1, "Domain name is required.").max(253),
  registrarHint: z.string().trim().max(32).optional(),
});

export async function GET(request: NextRequest) {
  try {
    const ctx = await requireWorkspaceRole("domain:read", request.headers);
    const { searchParams } = request.nextUrl;
    const q = searchParams.get("q") ?? undefined;
    const registrar = searchParams.get("registrar") ?? undefined;
    const status = searchParams.get("status") ?? undefined;
    const sortParam = searchParams.get("sort");
    const sort =
      sortParam === "expiresAt" ||
      sortParam === "status" ||
      sortParam === "updatedAt"
        ? sortParam
        : "fqdn";

    let syncErrors: Array<{ provider: string; message: string }> = [];
    let domains = await listWorkspaceDomains(ctx.workspace.id, {
      q,
      registrar,
      status,
      sort,
    });

    // Self-heal cold serverless instances / fresh page loads: if no domains exist locally yet
    // and no restrictive filter is hiding them, automatically sync connected providers once.
    if (domains.length === 0 && !q && !registrar && !status) {
      const conns = await listWorkspaceConnections(ctx.workspace.id);
      if (conns.some((c) => c.status !== "disconnected")) {
        const synced = await syncWorkspaceInfrastructure({
          workspaceId: ctx.workspace.id,
          actorUserId: ctx.user.id,
          ipAddress: ctx.ipAddress,
          userAgent: ctx.userAgent,
        });
        syncErrors = synced.errors;
        domains = await listWorkspaceDomains(ctx.workspace.id, { sort });
      }
    }

    return NextResponse.json({ domains, syncErrors });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const ctx = await requireWorkspaceRole("domain:sync", request.headers);
    const body = await request.json();
    const { fqdn, registrarHint } = addDomainSchema.parse(body);

    const domain = await addManualDomainToWorkspace({
      workspaceId: ctx.workspace.id,
      fqdn,
      registrarHint,
      actorUserId: ctx.user.id,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });

    return NextResponse.json({ domain }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
