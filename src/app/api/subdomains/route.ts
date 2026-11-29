import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, requireWorkspaceRole } from "@/lib/auth/session";
import {
  createSubdomainWorkflow,
  listWorkspaceSubdomains,
} from "@/lib/automation/workflows/subdomain-provision";
import { ensureWorkspaceDomainsHydrated } from "@/lib/sync/discovery";

const createSubdomainSchema = z.object({
  domainId: z.string().uuid("Valid root domain ID is required."),
  label: z.string().trim().min(1, "Subdomain label is required.").max(63),
  vercelProjectId: z.string().uuid().nullable().optional(),
  vercelProjectName: z.string().trim().max(120).nullable().optional(),
  targetType: z.enum(["CNAME", "A", "AAAA"]).optional(),
  targetValue: z.string().trim().optional(),
  proxied: z.boolean().optional(),
});

export async function GET(request: NextRequest) {
  try {
    const ctx = await requireWorkspaceRole("domain:read", request.headers);
    const { searchParams } = request.nextUrl;
    const domainId = searchParams.get("domainId") ?? undefined;
    const q = searchParams.get("q") ?? undefined;

    const subdomains = await listWorkspaceSubdomains(ctx.workspace.id, {
      domainId,
      q,
    });
    return NextResponse.json({ subdomains });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const ctx = await requireWorkspaceRole("subdomain:manage", request.headers);
    const parsed = createSubdomainSchema.parse(await request.json());

    await ensureWorkspaceDomainsHydrated({
      workspaceId: ctx.workspace.id,
      actorUserId: ctx.user.id,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });

    const subdomain = await createSubdomainWorkflow({
      workspaceId: ctx.workspace.id,
      domainId: parsed.domainId,
      label: parsed.label,
      vercelProjectId: parsed.vercelProjectId ?? null,
      vercelProjectName: parsed.vercelProjectName ?? null,
      targetType: parsed.targetType,
      targetValue: parsed.targetValue,
      proxied: parsed.proxied,
      actorUserId: ctx.user.id,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });

    return NextResponse.json({ subdomain }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
