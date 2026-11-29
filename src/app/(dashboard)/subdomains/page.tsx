import { getAuthenticatedContext } from "@/lib/auth/session";
import { hasWorkspacePermission } from "@/lib/auth/rbac";
import { listWorkspaceSubdomains } from "@/lib/automation/workflows/subdomain-provision";
import { listWorkspaceVercelProjects } from "@/lib/automation/workflows/vercel-attach";
import {
  ensureWorkspaceDomainsHydrated,
  listWorkspaceDomains,
} from "@/lib/sync/discovery";
import { SubdomainsClient } from "@/components/subdomains/subdomains-client";

export const dynamic = "force-dynamic";

export default async function SubdomainsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await getAuthenticatedContext();
  if (!ctx) return null;

  const sp = await searchParams;
  const domainId = typeof sp.domainId === "string" ? sp.domainId : null;

  await ensureWorkspaceDomainsHydrated({
    workspaceId: ctx.workspace.id,
    actorUserId: ctx.user.id,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });

  const [initialSubdomains, domains, vercelProjectsData] = await Promise.all([
    listWorkspaceSubdomains(ctx.workspace.id),
    listWorkspaceDomains(ctx.workspace.id),
    listWorkspaceVercelProjects(ctx.workspace.id),
  ]);

  const canManage = hasWorkspacePermission(ctx.role, "subdomain:manage");

  return (
    <SubdomainsClient
      initialSubdomains={initialSubdomains}
      domains={domains}
      projects={vercelProjectsData.projects}
      initialDomainId={domainId}
      canManage={canManage}
    />
  );
}
