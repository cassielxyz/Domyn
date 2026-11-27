import { getAuthenticatedContext } from "@/lib/auth/session";
import { hasWorkspacePermission } from "@/lib/auth/rbac";
import { listWorkspaceJobs } from "@/lib/automation/engine";
import { AutomationClient } from "@/components/automation/automation-client";

export default async function AutomationPage() {
  const ctx = await getAuthenticatedContext();
  if (!ctx) return null;

  const initialJobs = await listWorkspaceJobs(ctx.workspace.id, { limit: 100 });
  const canRunAutomation = hasWorkspacePermission(ctx.role, "automation:run");
  const canApproveNameservers = hasWorkspacePermission(
    ctx.role,
    "domain:approve_nameservers",
  );

  return (
    <AutomationClient
      initialJobs={initialJobs}
      canRunAutomation={canRunAutomation}
      canApproveNameservers={canApproveNameservers}
    />
  );
}
