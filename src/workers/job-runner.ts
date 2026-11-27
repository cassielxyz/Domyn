import { getDb } from "@/db";
import { domains } from "@/db/schema";
import { getNextJobRunBatch } from "@/lib/automation/engine";
import { runWorkspaceDriftAndExpiryMonitor } from "@/lib/automation/workflows/bulk-sync";
import "@/lib/automation/workflows/cloudflare-protect";
import "@/lib/automation/workflows/vercel-attach";
import "@/lib/automation/workflows/subdomain-provision";

export async function runWorkerTick(options: {
  workerId?: string;
  limit?: number;
  runDriftScan?: boolean;
} = {}) {
  const batch = await getNextJobRunBatch(
    options.workerId ?? "domyn-worker",
    options.limit ?? 10,
  );

  let driftSummaries = 0;
  if (options.runDriftScan) {
    const db = await getDb();
    const wsRows = await db
      .selectDistinct({ workspaceId: domains.workspaceId })
      .from(domains);
    for (const row of wsRows) {
      await runWorkspaceDriftAndExpiryMonitor(row.workspaceId);
      driftSummaries += 1;
    }
  }

  return {
    ...batch,
    driftWorkspacesScanned: driftSummaries,
  };
}

if (require.main === module) {
  const intervalMs = Number(process.env.DOMYN_WORKER_INTERVAL_MS ?? 15000);
  const runOnce = async () => {
    try {
      const res = await runWorkerTick({
        workerId: `worker-${process.pid}`,
        runDriftScan: false,
      });
      if (res.claimed > 0 || res.errors > 0) {
        console.log(
          JSON.stringify({
            event: "domyn.worker.tick",
            ...res,
            timestamp: new Date().toISOString(),
          }),
        );
      }
    } catch (err) {
      console.error("domyn.worker.tick_error", err);
    }
  };

  void runOnce();
  setInterval(() => {
    void runOnce();
  }, intervalMs);
}
