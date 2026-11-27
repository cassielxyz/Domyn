import { NextRequest, NextResponse } from "next/server";
import { handleApiError, requireWorkspaceRole } from "@/lib/auth/session";
import { recordAuditEvent } from "@/lib/automation/audit";
import {
  executeRegisteredJob,
  getJobDetail,
  transitionJobState,
} from "@/lib/automation/engine";
import "@/lib/automation/workflows/cloudflare-protect";
import "@/lib/automation/workflows/vercel-attach";
import "@/lib/automation/workflows/subdomain-provision";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireWorkspaceRole("automation:run", request.headers);
    const { id } = await context.params;
    const existing = await getJobDetail(ctx.workspace.id, id);
    if (!existing) {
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
