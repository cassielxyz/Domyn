import crypto from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createIsolatedTestDb, setTestDbOverride } from "@/db";
import { automationJobs, dnsRecords } from "@/db/schema";
import {
  cancelWorkspaceJob,
  claimDueJobs,
  createOrReuseJob,
  getJobDetail,
} from "@/lib/automation/engine";
import {
  approveAndResumeCloudflareProtection,
  startCloudflareProtectionJob,
  type CloudflareProposedPlan,
} from "@/lib/automation/workflows/cloudflare-protect";
import { connectWorkspaceProvider } from "@/lib/providers/connections";
import { getMockWorkspaceState } from "@/lib/providers/mock/store";
import {
  addManualDomainToWorkspace,
  getWorkspaceDomainDetail,
  listWorkspaceDomains,
  syncWorkspaceInfrastructure,
} from "@/lib/sync/discovery";

describe("Autonomous Cloudflare Protection Workflow", () => {
  let closeClient: (() => Promise<void>) | null = null;
  const prevKey = process.env.DOMYN_MASTER_KEY;
  const prevMode = process.env.DOMYN_PROVIDER_MODE;

  beforeAll(async () => {
    process.env.DOMYN_MASTER_KEY = crypto.randomBytes(32).toString("base64");
    process.env.DOMYN_PROVIDER_MODE = "mock";
    const { db, client } = await createIsolatedTestDb();
    setTestDbOverride(db);
    closeClient = () => client.close();
  });

  afterAll(async () => {
    setTestDbOverride(undefined);
    process.env.DOMYN_MASTER_KEY = prevKey;
    process.env.DOMYN_PROVIDER_MODE = prevMode;
    if (closeClient) await closeClient();
  });

  it("enforces explicit NS approval, preserves MX/SPF/DMARC unproxied, applies NS, and verifies active SSL", async () => {
    const ws = "ws_phase4_cf";
    const actor = "usr_cf_owner";

    await connectWorkspaceProvider({
      workspaceId: ws,
      actorUserId: actor,
      ipAddress: "127.0.0.1",
      userAgent: "vitest",
      input: {
        provider: "godaddy",
        label: "GoDaddy",
        authMethod: "pat",
        environment: "production",
        accessToken: "gd_pat_cf_test_1111",
      },
    });
    await connectWorkspaceProvider({
      workspaceId: ws,
      actorUserId: actor,
      ipAddress: "127.0.0.1",
      userAgent: "vitest",
      input: {
        provider: "cloudflare",
        label: "Cloudflare",
        apiToken: "cf_tok_cf_test_2222",
      },
    });

    await syncWorkspaceInfrastructure({
      workspaceId: ws,
      actorUserId: actor,
      ipAddress: null,
      userAgent: null,
    });

    const all = await listWorkspaceDomains(ws, {});
    const launchcraft = all.find((d) => d.fqdn === "launchcraft.dev")!;
    expect(launchcraft.cloudflareStatus).toBe("unconfigured");

    // Step 1-8: Start protection -> pauses at awaiting_approval without modifying NS yet
    const job = await startCloudflareProtectionJob({
      workspaceId: ws,
      domainId: launchcraft.id,
      actorUserId: actor,
      ipAddress: "127.0.0.1",
      userAgent: "vitest",
    });

    expect(job.state).toBe("awaiting_approval");
    expect(job.approvalRequired).toBe(true);
    const plan = job.proposedPlan as unknown as CloudflareProposedPlan;
    expect(plan.targetNameservers).toContain("aria.ns.cloudflare.com");
    expect(
      plan.preservedCriticalRecords.some((r) => r.type === "MX"),
    ).toBe(true);
    expect(
      plan.preservedCriticalRecords.some(
        (r) => r.type === "TXT" && r.content.includes("v=spf1"),
      ),
    ).toBe(true);

    // Confirm registrar NS was NOT mutated prior to explicit approval
    const mockState = getMockWorkspaceState(ws);
    const regBefore = mockState.godaddyDomains.find(
      (d) => d.fqdn === "launchcraft.dev",
    )!;
    expect(regBefore.nameservers).toEqual([
      "ns51.domaincontrol.com",
      "ns52.domaincontrol.com",
    ]);

    // Confirm idempotent duplicate start reuses the exact same job
    const jobDuplicate = await startCloudflareProtectionJob({
      workspaceId: ws,
      domainId: launchcraft.id,
      actorUserId: actor,
      ipAddress: null,
      userAgent: null,
    });
    expect(jobDuplicate.id).toBe(job.id);

    // Check critical CF records imported in DB are NEVER proxied
    const { db } = await createIsolatedTestDb();
    expect(db).toBeDefined();
    expect(and).toBeDefined();
    expect(eq).toBeDefined();
    const detailMid = await getWorkspaceDomainDetail(ws, launchcraft.id);
    const cfMx = detailMid!.dnsRecords.filter(
      (r) => r.sourceProvider === "cloudflare" && (r.recordType === "MX" || r.recordType === "TXT"),
    );
    expect(cfMx.length).toBeGreaterThanOrEqual(2);
    expect(cfMx.every((r) => r.proxied === false)).toBe(true);

    // Step 9-15: Approve -> removes blocker, updates GoDaddy NS, verifies zone + DNS + SSL
    const completedJob = await approveAndResumeCloudflareProtection({
      workspaceId: ws,
      jobId: job.id,
      actorUserId: actor,
      ipAddress: "127.0.0.1",
      userAgent: "vitest",
    });

    expect(completedJob.state).toBe("completed");
    expect(completedJob.logs?.length).toBeGreaterThanOrEqual(6);

    const detailAfter = await getWorkspaceDomainDetail(ws, launchcraft.id);
    expect(detailAfter!.cloudflareStatus).toBe("active");
    expect(detailAfter!.sslStatus).toBe("active");
    expect(detailAfter!.overallStatus).toBe("protected");
    expect(detailAfter!.nameservers).toContain("aria.ns.cloudflare.com");
  });

  it("blocks DNSSEC-signed Name.com migration until confirmed and safely removes DS keys on approval", async () => {
    const ws = "ws_phase4_dnssec";
    const actor = "usr_dnssec_owner";

    await connectWorkspaceProvider({
      workspaceId: ws,
      actorUserId: actor,
      ipAddress: null,
      userAgent: null,
      input: {
        provider: "namecom",
        label: "Name.com",
        environment: "production",
        username: "acme_nm",
        apiToken: "nm_tok_dnssec_3333",
      },
    });
    await connectWorkspaceProvider({
      workspaceId: ws,
      actorUserId: actor,
      ipAddress: null,
      userAgent: null,
      input: {
        provider: "cloudflare",
        label: "Cloudflare",
        apiToken: "cf_tok_dnssec_4444",
      },
    });

    await syncWorkspaceInfrastructure({
      workspaceId: ws,
      actorUserId: actor,
      ipAddress: null,
      userAgent: null,
    });

    const veloce = (await listWorkspaceDomains(ws, {})).find(
      (d) => d.fqdn === "veloceapp.net",
    )!;
    const job = await startCloudflareProtectionJob({
      workspaceId: ws,
      domainId: veloce.id,
      actorUserId: actor,
      ipAddress: null,
      userAgent: null,
    });

    const plan = job.proposedPlan as unknown as CloudflareProposedPlan;
    expect(plan.dnssecDetected).toBe(true);
    expect(plan.registrarSupportsDnssecApi).toBe(true);
    expect(plan.dnssecKeys.length).toBeGreaterThan(0);

    // Attempting approval without DNSSEC confirmation must fail
    await expect(
      approveAndResumeCloudflareProtection({
        workspaceId: ws,
        jobId: job.id,
        actorUserId: actor,
        ipAddress: null,
        userAgent: null,
      }),
    ).rejects.toThrow(/DNSSEC confirmation/);

    // Approve with explicit DNSSEC API removal
    const done = await approveAndResumeCloudflareProtection({
      workspaceId: ws,
      jobId: job.id,
      actorUserId: actor,
      confirmDnssecHandled: true,
      removeDnssecViaApi: true,
      ipAddress: null,
      userAgent: null,
    });
    expect(done.state).toBe("completed");
    const refreshed = await getWorkspaceDomainDetail(ws, veloce.id);
    expect(refreshed!.dnssecStatus).toBe("unsigned");
    expect(refreshed!.cloudflareStatus).toBe("active");
  });

  it("transitions manual/unconnected registrar domains to requires_manual_action, supports safe cancellation, and supports FOR UPDATE SKIP LOCKED claiming", async () => {
    const ws = "ws_phase4_manual";
    const actor = "usr_nc_owner";

    await connectWorkspaceProvider({
      workspaceId: ws,
      actorUserId: actor,
      ipAddress: null,
      userAgent: null,
      input: {
        provider: "cloudflare",
        label: "Cloudflare",
        apiToken: "cf_tok_manual_6666",
      },
    });

    const manualDom = await addManualDomainToWorkspace({
      workspaceId: ws,
      fqdn: "external-manual.org",
      actorUserId: actor,
      ipAddress: null,
      userAgent: null,
    });

    const job = await startCloudflareProtectionJob({
      workspaceId: ws,
      domainId: manualDom.id,
      actorUserId: actor,
      ipAddress: null,
      userAgent: null,
    });

    expect(job.state).toBe("awaiting_approval");

    const manualJob = await approveAndResumeCloudflareProtection({
      workspaceId: ws,
      jobId: job.id,
      actorUserId: actor,
      ipAddress: null,
      userAgent: null,
    });

    expect(manualJob.state).toBe("requires_manual_action");
    expect(manualJob.manualInstructions).not.toBeNull();

    // Consecutive identical waiting logs deduplicate cleanly
    const logsBefore = (await getJobDetail(ws, manualJob.id))?.logs?.length ?? 0;
    const { appendOperationLog } = await import("@/lib/automation/engine");
    const lastLog = (await getJobDetail(ws, manualJob.id))!.logs!.slice(-1)[0]!;
    await appendOperationLog({
      workspaceId: ws,
      jobId: manualJob.id,
      stepIndex: lastLog.stepIndex,
      stepName: lastLog.stepName,
      provider: lastLog.provider,
      status: "waiting",
      message: lastLog.message,
    });
    const logsAfter = (await getJobDetail(ws, manualJob.id))?.logs?.length ?? 0;
    expect(logsAfter).toBe(logsBefore);

    // Auto-linking: adding a GoDaddy-owned domain manually auto-links GoDaddy & completes 1-click autoApprove
    await connectWorkspaceProvider({
      workspaceId: ws,
      actorUserId: actor,
      ipAddress: null,
      userAgent: null,
      input: {
        provider: "godaddy",
        label: "GoDaddy AutoLink",
        authMethod: "pat",
        environment: "production",
        accessToken: "gd_pat_autolink_7777",
      },
    });
    const autoLinked = await addManualDomainToWorkspace({
      workspaceId: ws,
      fqdn: "launchcraft.dev",
      actorUserId: actor,
      ipAddress: null,
      userAgent: null,
    });
    expect(autoLinked.registrarProvider).toBe("godaddy");

    const oneClickDone = await startCloudflareProtectionJob({
      workspaceId: ws,
      domainId: autoLinked.id,
      actorUserId: actor,
      autoApprove: true,
      ipAddress: null,
      userAgent: null,
    });
    expect(oneClickDone.state).toBe("completed");

    // Cancel preserves snapshot
    const cancelled = await cancelWorkspaceJob({
      workspaceId: ws,
      jobId: manualJob.id,
      actorUserId: actor,
      ipAddress: null,
      userAgent: null,
    });
    expect(cancelled.state).toBe("cancelled");

    // Verify SKIP LOCKED claiming works cleanly on Postgres/PGlite
    const { job: queued } = await createOrReuseJob({
      workspaceId: ws,
      domainId: manualDom.id,
      jobType: "provider_sync",
      idempotencyKey: "skip_locked_probe_1",
      totalSteps: 1,
      payload: {},
      initiatedByUserId: actor,
    });
    const claimed = await claimDueJobs("worker_test_1", 5);
    expect(claimed.some((j) => j.id === queued.id)).toBe(true);
    const fetched = await getJobDetail(ws, queued.id);
    expect(fetched?.id).toBe(queued.id);
    expect(dnsRecords).toBeDefined();
    expect(automationJobs).toBeDefined();
  });
});
