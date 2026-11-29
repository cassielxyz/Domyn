import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, requireWorkspaceRole } from "@/lib/auth/session";
import { getJobDetail } from "@/lib/automation/engine";
import {
  approveAndResumeCloudflareProtection,
  startCloudflareProtectionJob,
} from "@/lib/automation/workflows/cloudflare-protect";
import { ensureWorkspaceDomainsHydrated } from "@/lib/sync/discovery";

const approveSchema = z.object({
  approved: z.literal(true),
  confirmDnssecHandled: z.boolean().optional(),
  removeDnssecViaApi: z.boolean().optional(),
  domainId: z.string().uuid().optional(),
});

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireWorkspaceRole(
      "domain:approve_nameservers",
      request.headers,
    );
    const { id } = await context.params;
    const body = approveSchema.parse(await request.json());

    const existing = await getJobDetail(ctx.workspace.id, id);
    if (!existing && body.domainId) {
      await ensureWorkspaceDomainsHydrated({
        workspaceId: ctx.workspace.id,
        actorUserId: ctx.user.id,
        ipAddress: ctx.ipAddress,
        userAgent: ctx.userAgent,
      });
      const recovered = await startCloudflareProtectionJob({
        workspaceId: ctx.workspace.id,
        domainId: body.domainId,
        actorUserId: ctx.user.id,
        autoApprove: true,
        ipAddress: ctx.ipAddress,
        userAgent: ctx.userAgent,
      });
      return NextResponse.json({ job: recovered });
    }

    const job = await approveAndResumeCloudflareProtection({
      workspaceId: ctx.workspace.id,
      jobId: id,
      actorUserId: ctx.user.id,
      confirmDnssecHandled: body.confirmDnssecHandled,
      removeDnssecViaApi: body.removeDnssecViaApi,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });

    return NextResponse.json({ job });
  } catch (error) {
    return handleApiError(error);
  }
}
