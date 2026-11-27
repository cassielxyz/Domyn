import { getAuthenticatedContext } from "@/lib/auth/session";
import { hasWorkspacePermission } from "@/lib/auth/rbac";
import { listWorkspaceConnections } from "@/lib/providers/connections";
import { ProvidersClient } from "@/components/providers/providers-client";

export default async function ProvidersPage() {
  const ctx = await getAuthenticatedContext();
  if (!ctx) return null;

  const connections = await listWorkspaceConnections(ctx.workspace.id);
  const canManage = hasWorkspacePermission(ctx.role, "provider:manage");

  return (
    <ProvidersClient
      initialConnections={connections}
      canManage={canManage}
      egressIpv4Hint={process.env.DOMYN_EGRESS_IPV4 ?? null}
    />
  );
}
