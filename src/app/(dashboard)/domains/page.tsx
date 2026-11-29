import { getAuthenticatedContext } from "@/lib/auth/session";
import { hasWorkspacePermission } from "@/lib/auth/rbac";
import { listWorkspaceConnections } from "@/lib/providers/connections";
import {
  listWorkspaceDomains,
  syncWorkspaceIfLiveStale,
} from "@/lib/sync/discovery";
import {
  DomainsClient,
  type DomainFiltersState,
} from "@/components/domains/domains-client";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const revalidate = 0;

export default async function DomainsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await getAuthenticatedContext();
  if (!ctx) return null;

  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q : "";
  const registrar = typeof sp.registrar === "string" ? sp.registrar : "all";
  const status = typeof sp.status === "string" ? sp.status : "all";
  const sortRaw = typeof sp.sort === "string" ? sp.sort : "fqdn";
  const sort: DomainFiltersState["sort"] =
    sortRaw === "expiresAt" || sortRaw === "status" || sortRaw === "updatedAt"
      ? sortRaw
      : "fqdn";
  const selectedDomainId = typeof sp.domain === "string" ? sp.domain : null;

  const [connections, existingDomains] = await Promise.all([
    listWorkspaceConnections(ctx.workspace.id),
    listWorkspaceDomains(ctx.workspace.id, {
      q: q || undefined,
      registrar: registrar !== "all" ? registrar : undefined,
      status: status !== "all" ? status : undefined,
      sort,
    }),
  ]);
  const hasConnectedProviders = connections.some(
    (c) => c.status !== "disconnected",
  );

  let initialDomains = existingDomains;
  let initialSyncErrors: Array<{ provider: string; message: string }> = [];

  if (
    hasConnectedProviders &&
    !q &&
    registrar === "all" &&
    status === "all"
  ) {
    try {
      initialSyncErrors = await syncWorkspaceIfLiveStale({
        workspaceId: ctx.workspace.id,
        actorUserId: ctx.user.id,
        ipAddress: ctx.ipAddress,
        userAgent: ctx.userAgent,
        forceIfEmpty: existingDomains.length === 0,
      });
      initialDomains = await listWorkspaceDomains(ctx.workspace.id, {
        q: q || undefined,
        registrar: registrar !== "all" ? registrar : undefined,
        status: status !== "all" ? status : undefined,
        sort,
      });
    } catch (err) {
      initialSyncErrors = [
        {
          provider: "sync",
          message:
            err instanceof Error
              ? err.message
              : "Automatic initial provider sync failed.",
        },
      ];
    }
  }

  const canSync = hasWorkspacePermission(ctx.role, "domain:sync");
  const canRunAutomation = hasWorkspacePermission(ctx.role, "automation:run");
  const canApproveNameservers = hasWorkspacePermission(
    ctx.role,
    "domain:approve_nameservers",
  );

  return (
    <DomainsClient
      workspaceId={ctx.workspace.id}
      initialDomains={initialDomains}
      initialFilters={{ q, registrar, status, sort }}
      initialSelectedDomainId={selectedDomainId}
      initialSyncErrors={initialSyncErrors}
      hasConnectedProviders={hasConnectedProviders}
      canSync={canSync}
      canRunAutomation={canRunAutomation}
      canApproveNameservers={canApproveNameservers}
    />
  );
}
