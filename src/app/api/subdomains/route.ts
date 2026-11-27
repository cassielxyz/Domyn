import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, requireWorkspaceRole } from "@/lib/auth/session";
import {
  createSubdomainWorkflow,
  listWorkspaceSubdomains,
} from "@/lib/automation/workflows/subdomain-provision";

const createSubdomainSchema = z.object({
  domainId: z.string().uuid("Valid root domain ID is required."),
  label: z.string().trim().min(1, "Subdomain label is required.").max(63),
  vercelProjectId: z.string().uuid().nullable().optional(),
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

    const subdomain = await createSubdomainWorkflow({
      workspaceId: ctx.workspace.id,
      domainId: parsed.domainId,
      label: parsed.label,
      vercelProjectId: parsed.vercelProjectId ?? null,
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
