import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { hasWorkspacePermission } from "@/lib/auth/rbac";
import {
  AuthzError,
  handleApiError,
  requireWorkspaceRole,
} from "@/lib/auth/session";
import { attachDomainToVercelWorkflow } from "@/lib/automation/workflows/vercel-attach";
import { ensureWorkspaceDomainsHydrated } from "@/lib/sync/discovery";

const attachSchema = z.object({
  vercelProjectId: z.string().uuid("Valid Vercel project ID is required."),
  includeWwwRedirect: z.boolean().optional(),
  apexAsCanonical: z.boolean().optional(),
});

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireWorkspaceRole("automation:run", request.headers);
    if (!hasWorkspacePermission(ctx.role, "domain:mutate_dns")) {
      throw new AuthzError(403, "Insufficient permissions to mutate DNS.");
    }
    const { id } = await context.params;
    const parsed = attachSchema.parse(await request.json());

    await ensureWorkspaceDomainsHydrated({
      workspaceId: ctx.workspace.id,
      actorUserId: ctx.user.id,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });

    const job = await attachDomainToVercelWorkflow({
      workspaceId: ctx.workspace.id,
      domainId: id,
      vercelProjectId: parsed.vercelProjectId,
      includeWwwRedirect: parsed.includeWwwRedirect,
      apexAsCanonical: parsed.apexAsCanonical,
      actorUserId: ctx.user.id,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });

    return NextResponse.json({ job }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
