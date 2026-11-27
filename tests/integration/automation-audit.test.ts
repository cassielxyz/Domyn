import crypto from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createIsolatedTestDb, setTestDbOverride } from "@/db";
import { domains } from "@/db/schema";
import { eq } from "drizzle-orm";
import {
  buildJobRollbackRunbook,
  listWorkspaceAuditEvents,
  runWorkspaceDriftAndExpiryMonitor,
  startBulkCloudflareProtectWorkflow,
} from "@/lib/automation/workflows/bulk-sync";
import { connectWorkspaceProvider } from "@/lib/providers/connections";
import { getMockWorkspaceState } from "@/lib/providers/mock/store";
import {
  listWorkspaceDomains,
  syncWorkspaceInfrastructure,
} from "@/lib/sync/discovery";
import { runWorkerTick } from "@/workers/job-runner";

describe("Phase 7 — Bulk Automation, Drift Monitor, Audit & Worker Tick", () => {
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

  it("isolates failing domain IDs in bulk protect, builds rollback runbooks, detects NS drift, and queries audit log", async () => {
    const ws = "ws_phase7_ops";
    const actor = "usr_ops_owner";

    await connectWorkspaceProvider({
      workspaceId: ws,
      actorUserId: actor,
      ipAddress: null,
      userAgent: null,
      input: {
        provider: "godaddy",
        label: "GoDaddy",
        authMethod: "pat",
        environment: "production",
        accessToken: "gd_pat_ops_1111",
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
        apiToken: "cf_tok_ops_2222",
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
    const acme = all.find((d) => d.fqdn === "acmecloud.io")!;

    // 1. Bulk Protect with an invalid non-existent UUID to verify per-domain fault isolation
    const bulkResult = await startBulkCloudflareProtectWorkflow({
      workspaceId: ws,
      domainIds: [
        launchcraft.id,
        "00000000-0000-4000-8000-000000000999",
        acme.id,
      ],
      actorUserId: actor,
      ipAddress: "127.0.0.1",
      userAgent: "vitest",
    });

    expect(bulkResult.jobs).toHaveLength(2);
    expect(bulkResult.errors).toHaveLength(1);
    expect(bulkResult.parentJob.state).toBe("completed");

    // 2. Rollback runbook generation for launchcraft.dev approval job
    const launchJob = bulkResult.jobs.find((j) => j.domainFqdn === "launchcraft.dev")!;
    const runbook = buildJobRollbackRunbook(launchJob);
    expect(runbook.available).toBe(true);
    expect(runbook.originalNameservers).toContain("ns51.domaincontrol.com");

    // 3. Simulate nameserver drift on active Cloudflare zone acmecloud.io
    const mockState = getMockWorkspaceState(ws);
    const regAcme = mockState.godaddyDomains.find((d) => d.fqdn === "acmecloud.io")!;
    regAcme.nameservers = ["ns1.hijacked.example", "ns2.hijacked.example"];

    const monitor = await runWorkspaceDriftAndExpiryMonitor(ws);
    expect(monitor.driftedDomains).toContain("acmecloud.io");

    const { db } = await createIsolatedTestDb();
    expect(db).toBeDefined();
    expect(domains).toBeDefined();
    expect(eq).toBeDefined();

    // 4. Worker tick runs without crashing
    const tick = await runWorkerTick({ workerId: "vitest-worker", limit: 5 });
    expect(tick.errors).toBe(0);

    // 5. Audit events recorded & filterable
    const audit = await listWorkspaceAuditEvents(ws, { action: "automation." });
    expect(audit.some((e) => e.action === "automation.bulk_protect_executed")).toBe(true);
  });
});
