import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, requireWorkspaceRole } from "@/lib/auth/session";
import { recordAuditEvent } from "@/lib/automation/audit";
import {
  executeRegisteredJob,
  getJobDetail,
  transitionJobState,
} from "@/lib/automation/engine";
import { startCloudflareProtectionJob } from "@/lib/automation/workflows/cloudflare-protect";
import { ensureWorkspaceDomainsHydrated } from "@/lib/sync/discovery";
import "@/lib/automation/workflows/vercel-attach";
import "@/lib/automation/workflows/subdomain-provision";

const retryBodySchema = z
  .object({
    domainId: z.string().uuid().optional(),
  })
  .optional();

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireWorkspaceRole("automation:run", request.headers);
    const { id } = await context.params;
    const rawBody = await request.text().catch(() => "");
    const parsedBody = retryBodySchema.safeParse(
      rawBody ? JSON.parse(rawBody) : undefined,
    );
    const fallbackDomainId = parsedBody.success
      ? parsedBody.data?.domainId
      : undefined;

    const existing = await getJobDetail(ctx.workspace.id, id);
    if (!existing) {
      if (fallbackDomainId) {
        await ensureWorkspaceDomainsHydrated({
          workspaceId: ctx.workspace.id,
          actorUserId: ctx.user.id,
          ipAddress: ctx.ipAddress,
          userAgent: ctx.userAgent,
        });
        const recoveredJob = await startCloudflareProtectionJob({
          workspaceId: ctx.workspace.id,
          domainId: fallbackDomainId,
          actorUserId: ctx.user.id,
          autoApprove: true,
          ipAddress: ctx.ipAddress,
          userAgent: ctx.userAgent,
        });
        return NextResponse.json({ job: recoveredJob });
      }
      return NextResponse.json({ error: "Job not found." }, { status: 404 });
    }

    if (
      !["failed", "propagating", "verifying", "requires_manual_action"].includes(
        existing.state,
      )
    ) {
      return NextResponse.json(
        { error: `Job in state "${existing.state}" cannot be retried.` },
        { status: 400 },
      );
    }

    await transitionJobState(ctx.workspace.id, existing.id, {
      state: "verifying",
      nextRunAt: new Date(),
      errorCode: null,
      errorMessage: null,
    });

    const job = await executeRegisteredJob(ctx.workspace.id, existing.id);

    await recordAuditEvent({
      workspaceId: ctx.workspace.id,
      actorUserId: ctx.user.id,
      action: "automation.job_retried",
      resourceType: "automation_job",
      resourceId: existing.id,
      outcome: "success",
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });

    return NextResponse.json({ job });
  } catch (error) {
    return handleApiError(error);
  }
}
