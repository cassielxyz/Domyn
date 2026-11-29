import { and, asc, desc, eq, inArray, lte } from "drizzle-orm";
import { getDb } from "@/db";
import {
  automationJobs,
  domains,
  operationLogs,
  type AutomationJobState,
  type AutomationJobType,
} from "@/db/schema";
import { recordAuditEvent } from "./audit";
import { redactSecrets } from "@/lib/security/redact";

export interface OperationLogDto {
  id: string;
  stepIndex: number;
  stepName: string;
  provider: string | null;
  status: "running" | "succeeded" | "failed" | "waiting" | "skipped";
  message: string;
  details: Record<string, unknown>;
  durationMs: number | null;
  createdAt: string;
}

export interface AutomationJobDto {
  id: string;
  workspaceId: string;
  domainId: string | null;
  domainFqdn: string | null;
  jobType: AutomationJobType;
  state: AutomationJobState;
  idempotencyKey: string;
  currentStep: string;
  totalSteps: number;
  payload: Record<string, unknown>;
  proposedPlan: Record<string, unknown> | null;
  rollbackSnapshot: Record<string, unknown> | null;
  manualInstructions: Record<string, unknown> | null;
  approvalRequired: boolean;
  approvedByUserId: string | null;
  approvedAt: string | null;
  attempts: number;
  maxAttempts: number;
  nextRunAt: string;
  initiatedByUserId: string;
  startedAt: string | null;
  completedAt: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
  logs?: OperationLogDto[];
}

export type JobExecutionHandler = (
  job: typeof automationJobs.$inferSelect,
  options?: Record<string, unknown>,
) => Promise<void>;

const handlerRegistry = new Map<AutomationJobType, JobExecutionHandler>();

export function registerJobHandler(
  jobType: AutomationJobType,
  handler: JobExecutionHandler,
): void {
  handlerRegistry.set(jobType, handler);
}

function serializeJob(
  row: typeof automationJobs.$inferSelect,
  domainFqdn: string | null = null,
  logs?: OperationLogDto[],
): AutomationJobDto {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    domainId: row.domainId,
    domainFqdn,
    jobType: row.jobType,
    state: row.state,
    idempotencyKey: row.idempotencyKey,
    currentStep: row.currentStep,
    totalSteps: row.totalSteps,
    payload: row.payloadJson,
    proposedPlan: row.proposedPlanJson ?? null,
    rollbackSnapshot: row.rollbackSnapshotJson ?? null,
    manualInstructions: row.manualInstructionsJson ?? null,
    approvalRequired: row.approvalRequired,
    approvedByUserId: row.approvedByUserId,
    approvedAt: row.approvedAt ? row.approvedAt.toISOString() : null,
    attempts: row.attempts,
    maxAttempts: row.maxAttempts,
    nextRunAt: row.nextRunAt.toISOString(),
    initiatedByUserId: row.initiatedByUserId,
    startedAt: row.startedAt ? row.startedAt.toISOString() : null,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    errorCode: row.errorCode,
    errorMessage: row.errorMessage,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    ...(logs ? { logs } : {}),
  };
}

export async function appendOperationLog(input: {
  workspaceId: string;
  jobId: string;
  stepIndex: number;
  stepName: string;
  provider?: string | null;
  status: "running" | "succeeded" | "failed" | "waiting" | "skipped";
  message: string;
  details?: Record<string, unknown>;
  durationMs?: number | null;
}): Promise<void> {
  const db = await getDb();

  if (input.status === "waiting") {
    const [latest] = await db
      .select()
      .from(operationLogs)
      .where(eq(operationLogs.jobId, input.jobId))
      .orderBy(desc(operationLogs.createdAt))
      .limit(1);

    if (
      latest &&
      latest.status === "waiting" &&
      latest.stepIndex === input.stepIndex &&
      latest.stepName === input.stepName.slice(0, 120) &&
      latest.message === input.message
    ) {
      return;
    }
  }

  await db.insert(operationLogs).values({
    workspaceId: input.workspaceId,
    jobId: input.jobId,
    stepIndex: input.stepIndex,
    stepName: input.stepName.slice(0, 120),
    provider: input.provider ? input.provider.slice(0, 32) : null,
    status: input.status,
    message: input.message,
    detailsJson: redactSecrets(input.details ?? {}),
    durationMs: input.durationMs ?? null,
  });
}

export async function createOrReuseJob(input: {
  workspaceId: string;
  domainId?: string | null;
  jobType: AutomationJobType;
  idempotencyKey: string;
  totalSteps: number;
  payload: Record<string, unknown>;
  initiatedByUserId: string;
}): Promise<{ job: typeof automationJobs.$inferSelect; created: boolean }> {
  const db = await getDb();
  const [existing] = await db
    .select()
    .from(automationJobs)
    .where(
      and(
        eq(automationJobs.workspaceId, input.workspaceId),
        eq(automationJobs.idempotencyKey, input.idempotencyKey),
      ),
    )
    .limit(1);

  if (existing) {
    return { job: existing, created: false };
  }

  const [created] = await db
    .insert(automationJobs)
    .values({
      workspaceId: input.workspaceId,
      domainId: input.domainId ?? null,
      jobType: input.jobType,
      state: "pending",
      idempotencyKey: input.idempotencyKey,
      currentStep: "queued",
      totalSteps: input.totalSteps,
      payloadJson: redactSecrets(input.payload),
      initiatedByUserId: input.initiatedByUserId,
    })
    .returning();

  return { job: created!, created: true };
}

export async function transitionJobState(
  workspaceId: string,
  jobId: string,
  patch: Partial<{
    state: AutomationJobState;
    currentStep: string;
    payloadJson: Record<string, unknown>;
    proposedPlanJson: Record<string, unknown> | null;
    rollbackSnapshotJson: Record<string, unknown> | null;
    manualInstructionsJson: Record<string, unknown> | null;
    approvalRequired: boolean;
    approvedByUserId: string | null;
    approvedAt: Date | null;
    attempts: number;
    nextRunAt: Date;
    lockedAt: Date | null;
    lockedBy: string | null;
    startedAt: Date | null;
    completedAt: Date | null;
    errorCode: string | null;
    errorMessage: string | null;
  }>,
): Promise<typeof automationJobs.$inferSelect> {
  const db = await getDb();
  const [updated] = await db
    .update(automationJobs)
    .set({
      ...patch,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(automationJobs.id, jobId),
        eq(automationJobs.workspaceId, workspaceId),
      ),
    )
    .returning();

  if (!updated) {
    throw new Error("Automation job not found in workspace.");
  }
  return updated;
}

export async function scheduleJobRetry(
  workspaceId: string,
  job: typeof automationJobs.$inferSelect,
  errorCode: string,
  errorMessage: string,
): Promise<typeof automationJobs.$inferSelect> {
  const nextAttempts = job.attempts + 1;
  if (nextAttempts >= job.maxAttempts) {
    return transitionJobState(workspaceId, job.id, {
      state: "failed",
      attempts: nextAttempts,
      errorCode,
      errorMessage,
      lockedAt: null,
      lockedBy: null,
    });
  }

  const delayMs = Math.min(300_000, Math.pow(2, nextAttempts) * 2000);
  return transitionJobState(workspaceId, job.id, {
    state: "propagating",
    attempts: nextAttempts,
    nextRunAt: new Date(Date.now() + delayMs),
    errorCode,
    errorMessage,
    lockedAt: null,
    lockedBy: null,
  });
}

export async function claimDueJobs(
  workerId: string,
  limit = 10,
): Promise<Array<typeof automationJobs.$inferSelect>> {
  const db = await getDb();
  const now = new Date();
  return await db.transaction(async (tx) => {
    const due = await tx
      .select()
      .from(automationJobs)
      .where(
        and(
          inArray(automationJobs.state, ["pending", "propagating", "verifying"]),
          lte(automationJobs.nextRunAt, now),
        ),
      )
      .orderBy(asc(automationJobs.nextRunAt))
      .limit(limit)
      .for("update", { skipLocked: true });

    if (due.length === 0) return [];

    const ids = due.map((j) => j.id);
    await tx
      .update(automationJobs)
      .set({
        lockedAt: now,
        lockedBy: workerId.slice(0, 128),
        updatedAt: now,
      })
      .where(inArray(automationJobs.id, ids));

    return due;
  });
}

export async function executeRegisteredJob(
  workspaceId: string,
  jobId: string,
  options?: Record<string, unknown>,
): Promise<AutomationJobDto> {
  const db = await getDb();
  const [job] = await db
    .select()
    .from(automationJobs)
    .where(
      and(
        eq(automationJobs.id, jobId),
        eq(automationJobs.workspaceId, workspaceId),
      ),
    )
    .limit(1);

  if (!job) {
    throw new Error("Automation job not found.");
  }

  const handler = handlerRegistry.get(job.jobType);
  if (!handler) {
    throw new Error(`No handler registered for job type: ${job.jobType}`);
  }

  await handler(job, options);
  const detail = await getJobDetail(workspaceId, jobId);
  return detail!;
}

export async function cancelWorkspaceJob(input: {
  workspaceId: string;
  jobId: string;
  actorUserId: string;
  ipAddress: string | null;
  userAgent: string | null;
}): Promise<AutomationJobDto> {
  const db = await getDb();
  const [job] = await db
    .select()
    .from(automationJobs)
    .where(
      and(
        eq(automationJobs.id, input.jobId),
        eq(automationJobs.workspaceId, input.workspaceId),
      ),
    )
    .limit(1);

  if (!job) {
    throw new Error("Automation job not found.");
  }

  if (
    !["pending", "validating", "awaiting_approval", "propagating", "requires_manual_action", "failed"].includes(
      job.state,
    )
  ) {
    throw new Error(`Cannot safely cancel job while in state "${job.state}".`);
  }

  await transitionJobState(input.workspaceId, job.id, {
    state: "cancelled",
    currentStep: "cancelled_by_user",
    lockedAt: null,
    lockedBy: null,
  });

  await appendOperationLog({
    workspaceId: input.workspaceId,
    jobId: job.id,
    stepIndex: 99,
    stepName: "job_cancelled",
    status: "skipped",
    message: "Job safely cancelled prior to completion. Existing DNS snapshot preserved.",
  });

  await recordAuditEvent({
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
    action: "automation.job_cancelled",
    resourceType: "automation_job",
    resourceId: job.id,
    outcome: "success",
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
  });

  return (await getJobDetail(input.workspaceId, job.id))!;
}

export async function listWorkspaceJobs(
  workspaceId: string,
  filters: { domainId?: string; state?: string; limit?: number } = {},
): Promise<AutomationJobDto[]> {
  const db = await getDb();
  const conditions = [eq(automationJobs.workspaceId, workspaceId)];
  if (filters.domainId) {
    conditions.push(eq(automationJobs.domainId, filters.domainId));
  }
  if (filters.state && filters.state !== "all") {
    conditions.push(eq(automationJobs.state, filters.state as AutomationJobState));
  }

  const rows = await db
    .select({
      job: automationJobs,
      domainFqdn: domains.fqdn,
    })
    .from(automationJobs)
    .leftJoin(domains, eq(automationJobs.domainId, domains.id))
    .where(and(...conditions))
    .orderBy(desc(automationJobs.createdAt))
    .limit(filters.limit ?? 50);

  return rows.map((r) => serializeJob(r.job, r.domainFqdn));
}

export async function getJobDetail(
  workspaceId: string,
  jobId: string,
): Promise<AutomationJobDto | null> {
  const db = await getDb();
  const [row] = await db
    .select({
      job: automationJobs,
      domainFqdn: domains.fqdn,
    })
    .from(automationJobs)
    .leftJoin(domains, eq(automationJobs.domainId, domains.id))
    .where(
      and(
        eq(automationJobs.id, jobId),
        eq(automationJobs.workspaceId, workspaceId),
      ),
    )
    .limit(1);

  if (!row) return null;

  const logs = await db
    .select()
    .from(operationLogs)
    .where(
      and(
        eq(operationLogs.jobId, jobId),
        eq(operationLogs.workspaceId, workspaceId),
      ),
    )
    .orderBy(asc(operationLogs.stepIndex), asc(operationLogs.createdAt));

  return serializeJob(
    row.job,
    row.domainFqdn,
    logs.map((l) => ({
      id: l.id,
      stepIndex: l.stepIndex,
      stepName: l.stepName,
      provider: l.provider,
      status: l.status,
      message: l.message,
      details: l.detailsJson,
      durationMs: l.durationMs,
      createdAt: l.createdAt.toISOString(),
    })),
  );
}

export async function getNextJobRunBatch(
  workerId: string,
  limit = 10,
): Promise<{ claimed: number; processed: number; errors: number }> {
  const due = await claimDueJobs(workerId, limit);
  let processed = 0;
  let errors = 0;

  for (const job of due) {
    try {
      const handler = handlerRegistry.get(job.jobType);
      if (!handler) {
        await transitionJobState(job.workspaceId, job.id, {
          state: "failed",
          errorCode: "HANDLER_MISSING",
          errorMessage: `No registered worker handler for ${job.jobType}.`,
          lockedAt: null,
          lockedBy: null,
        });
        errors += 1;
        continue;
      }
      await handler(job, { isBackgroundTick: true });
      processed += 1;
    } catch (err) {
      errors += 1;
      await scheduleJobRetry(
        job.workspaceId,
        job,
        "WORKER_EXECUTION_ERROR",
        err instanceof Error ? err.message : "Background job failed.",
      );
    }
  }

  return { claimed: due.length, processed, errors };
}
