import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, requireWorkspaceRole } from "@/lib/auth/session";
import {
  addManualDomainToWorkspace,
  listWorkspaceDomains,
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

    const domains = await listWorkspaceDomains(ctx.workspace.id, {
      q,
      registrar,
      status,
      sort,
    });

    return NextResponse.json({ domains });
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
