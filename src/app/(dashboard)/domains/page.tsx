import { getAuthenticatedContext } from "@/lib/auth/session";
import { hasWorkspacePermission } from "@/lib/auth/rbac";
import { listWorkspaceDomains } from "@/lib/sync/discovery";
import {
  DomainsClient,
  type DomainFiltersState,
} from "@/components/domains/domains-client";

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

  const initialDomains = await listWorkspaceDomains(ctx.workspace.id, {
    q: q || undefined,
    registrar: registrar !== "all" ? registrar : undefined,
    status: status !== "all" ? status : undefined,
    sort,
  });

  const canSync = hasWorkspacePermission(ctx.role, "domain:sync");
  const canRunAutomation = hasWorkspacePermission(ctx.role, "automation:run");
  const canApproveNameservers = hasWorkspacePermission(
    ctx.role,
    "domain:approve_nameservers",
  );

  return (
    <DomainsClient
      initialDomains={initialDomains}
      initialFilters={{ q, registrar, status, sort }}
      initialSelectedDomainId={selectedDomainId}
      canSync={canSync}
      canRunAutomation={canRunAutomation}
      canApproveNameservers={canApproveNameservers}
    />
  );
}
