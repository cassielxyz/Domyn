import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, requireWorkspaceRole } from "@/lib/auth/session";
import { approveAndResumeCloudflareProtection } from "@/lib/automation/workflows/cloudflare-protect";

const approveSchema = z.object({
  approved: z.literal(true),
  confirmDnssecHandled: z.boolean().optional(),
  removeDnssecViaApi: z.boolean().optional(),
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
