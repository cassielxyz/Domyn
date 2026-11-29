import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { providerConnections } from "@/db/schema";
import { recordAuditEvent } from "@/lib/automation/audit";
import { handleApiError, requireWorkspaceRole } from "@/lib/auth/session";
import { attachSealedVaultCookie } from "@/lib/auth/vault-cookie";
import { REQUIRED_PROVIDERS } from "@/lib/providers/metadata";
import { syncWorkspaceInfrastructure } from "@/lib/sync/discovery";

export const ONBOARDED_COOKIE_NAME = "domyn_onboarded";

export async function POST(request: NextRequest) {
  try {
    const ctx = await requireWorkspaceRole("provider:manage", request.headers);
    const db = await getDb();

    const rows = await db
      .select()
      .from(providerConnections)
      .where(eq(providerConnections.workspaceId, ctx.workspace.id));

    const connectedTypes = new Set(
      rows.filter((r) => r.status !== "disconnected").map((r) => r.provider),
    );
    const missing = REQUIRED_PROVIDERS.filter((p) => !connectedTypes.has(p));

    if (missing.length > 0) {
      return NextResponse.json(
        {
          error: `Connect all required platforms first (GoDaddy, Cloudflare, Vercel). Remaining: ${missing.join(", ")}.`,
        },
        { status: 400 },
      );
    }

    const syncSummary = await syncWorkspaceInfrastructure({
      workspaceId: ctx.workspace.id,
      actorUserId: ctx.user.id,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });

    await recordAuditEvent({
      workspaceId: ctx.workspace.id,
      actorUserId: ctx.user.id,
      action: "onboarding.completed",
      resourceType: "workspace",
      resourceId: ctx.workspace.id,
      outcome: "success",
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
      metadata: {
        connectedProviders: Array.from(connectedTypes),
        discoveredDomains: syncSummary.discoveredDomains,
      },
    });

    const isHttps = request.nextUrl.protocol === "https:";
    const response = NextResponse.json({
      ok: true,
      synced: syncSummary,
    });

    await attachSealedVaultCookie(response, ctx.workspace.id, isHttps);
    response.cookies.set(ONBOARDED_COOKIE_NAME, ctx.workspace.id, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: isHttps,
      maxAge: 60 * 60 * 24 * 30,
    });

    return response;
  } catch (error) {
    return handleApiError(error);
  }
}
