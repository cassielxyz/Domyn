import { NextRequest, NextResponse } from "next/server";
import { handleApiError, requireWorkspaceRole } from "@/lib/auth/session";
import {
  connectProviderSchema,
  connectWorkspaceProvider,
} from "@/lib/providers/connections";

export async function POST(request: NextRequest) {
  try {
    const ctx = await requireWorkspaceRole("provider:manage", request.headers);
    const raw = await request.json();
    const parsed = connectProviderSchema.parse(raw);

    const connection = await connectWorkspaceProvider({
      workspaceId: ctx.workspace.id,
      actorUserId: ctx.user.id,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
      input: parsed,
    });

    return NextResponse.json({ connection }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
