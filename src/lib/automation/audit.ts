import crypto from "node:crypto";
import { getDb } from "@/db";
import { auditEvents } from "@/db/schema";
import { redactSecrets } from "@/lib/security/redact";

export interface RecordAuditInput {
  workspaceId: string;
  actorUserId?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  outcome: "success" | "denied" | "failure";
  correlationId?: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown>;
}

// ASVS 16.3.1 / 16.3.2 / 16.3.3: Immutable security & operational audit logging without secret leakage.
export async function recordAuditEvent(input: RecordAuditInput): Promise<void> {
  const db = await getDb();
  const safeMeta = redactSecrets(input.metadata ?? {});
  await db.insert(auditEvents).values({
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId ?? null,
    action: input.action.slice(0, 96),
    resourceType: input.resourceType.slice(0, 48),
    resourceId: input.resourceId ? input.resourceId.slice(0, 160) : null,
    outcome: input.outcome,
    correlationId: input.correlationId ?? crypto.randomUUID(),
    ipAddress: input.ipAddress ? input.ipAddress.slice(0, 64) : null,
    userAgent: input.userAgent ? input.userAgent.slice(0, 256) : null,
    metadataJson: safeMeta,
  });
}
