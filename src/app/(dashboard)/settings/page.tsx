import { asc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { member, user } from "@/db/schema";
import { hasWorkspacePermission } from "@/lib/auth/rbac";
import { getAuthenticatedContext } from "@/lib/auth/session";
import { SettingsClient } from "@/components/settings/settings-client";

export default async function SettingsPage() {
  const ctx = await getAuthenticatedContext();
  if (!ctx) return null;

  const db = await getDb();
  const rows = await db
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
    .orderBy(asc(member.createdAt));

  return (
    <SettingsClient
      workspaceName={ctx.workspace.name}
      workspaceSlug={ctx.workspace.slug}
      currentUserRole={ctx.role}
      canManageMembers={hasWorkspacePermission(
        ctx.role,
        "workspace:manage_members",
      )}
      initialTwoFactorEnabled={ctx.user.twoFactorEnabled}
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
