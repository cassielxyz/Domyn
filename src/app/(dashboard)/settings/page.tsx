import { asc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { member, user } from "@/db/schema";
import { hasWorkspacePermission } from "@/lib/auth/rbac";
import { getAuthenticatedContext } from "@/lib/auth/session";
import { getWorkspaceOverview } from "@/lib/dashboard/overview";
import { listWorkspaceConnections } from "@/lib/providers/connections";
import { syncWorkspaceIfLiveStale } from "@/lib/sync/discovery";
import { SettingsClient } from "@/components/settings/settings-client";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const revalidate = 0;

export default async function SettingsPage() {
  const ctx = await getAuthenticatedContext();
  if (!ctx) return null;

  const db = await getDb();
  const [rows, initialOverview, connections] = await Promise.all([
    db
      .select({
        id: member.id,
        userId: member.userId,
        role: member.role,
        createdAt: member.createdAt,
        name: user.name,
        email: user.email,
      })
      .from(member)
      .innerJoin(user, eq(member.userId, user.id))
      .where(eq(member.organizationId, ctx.workspace.id))
      .orderBy(asc(member.createdAt)),
    getWorkspaceOverview(ctx.workspace.id),
    listWorkspaceConnections(ctx.workspace.id),
  ]);

  let overview = initialOverview;
  if (connections.some((c) => c.status !== "disconnected")) {
    await syncWorkspaceIfLiveStale({
      workspaceId: ctx.workspace.id,
      actorUserId: ctx.user.id,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
      forceIfEmpty: overview.stats.totalDomains === 0,
    }).catch(() => undefined);
    overview = await getWorkspaceOverview(ctx.workspace.id);
  }

  return (
    <SettingsClient
      workspaceName={ctx.workspace.name}
      workspaceSlug={ctx.workspace.slug}
      currentUserRole={ctx.role}
      canManageMembers={hasWorkspacePermission(
        ctx.role,
        "workspace:manage_members",
      )}
      overview={overview}
      connections={connections}
      initialMembers={rows.map((r) => ({
        id: r.id,
        userId: r.userId,
        name: r.name,
        email: r.email,
        role: r.role,
        createdAt: r.createdAt.toISOString(),
      }))}
    />
  );
}
