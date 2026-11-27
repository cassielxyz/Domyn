import { getAuthenticatedContext } from "@/lib/auth/session";
import { listWorkspaceAuditEvents } from "@/lib/automation/workflows/bulk-sync";
import { AuditClient } from "@/components/audit/audit-client";

export default async function AuditPage() {
  const ctx = await getAuthenticatedContext();
  if (!ctx) return null;

  const initialEvents = await listWorkspaceAuditEvents(ctx.workspace.id, {
    limit: 200,
  });

  return <AuditClient initialEvents={initialEvents} />;
}
