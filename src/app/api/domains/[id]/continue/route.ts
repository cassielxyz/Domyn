import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, requireWorkspaceRole } from "@/lib/auth/session";
import { continueDomainProcess } from "@/lib/automation/workflows/vercel-attach";

const continueSchema = z
  .object({
    vercelProjectId: z.string().uuid().optional(),
  })
  .optional();

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireWorkspaceRole("automation:run", request.headers);
    const { id } = await context.params;
    const raw = await request.text();
    const parsed = continueSchema.parse(raw ? JSON.parse(raw) : undefined);

    const result = await continueDomainProcess({
      workspaceId: ctx.workspace.id,
      domainId: id,
      vercelProjectId: parsed?.vercelProjectId,
      actorUserId: ctx.user.id,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });

    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
