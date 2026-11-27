import crypto from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createIsolatedTestDb, setTestDbOverride } from "@/db";
import { approveAndResumeCloudflareProtection, startCloudflareProtectionJob } from "@/lib/automation/workflows/cloudflare-protect";
import { listWorkspaceVercelProjects } from "@/lib/automation/workflows/vercel-attach";
import {
  createSubdomainWorkflow,
  deleteSubdomainWorkflow,
  listWorkspaceSubdomains,
  reassignSubdomainWorkflow,
  verifySubdomainWorkflow,
} from "@/lib/automation/workflows/subdomain-provision";
import { connectWorkspaceProvider } from "@/lib/providers/connections";
import {
  getWorkspaceDomainDetail,
  listWorkspaceDomains,
  syncWorkspaceInfrastructure,
} from "@/lib/sync/discovery";

describe("Subdomain Manager & Collision Prevention", () => {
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

  it("provisions Vercel subdomain, prevents duplicate/DNS collisions, reassigns projects, and deletes safely", async () => {
    const ws = "ws_phase6_sub";
    const actor = "usr_sub_owner";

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
        accessToken: "gd_pat_sub_1111",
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
        apiToken: "cf_tok_sub_2222",
      },
    });
    await connectWorkspaceProvider({
      workspaceId: ws,
      actorUserId: actor,
      ipAddress: null,
      userAgent: null,
      input: {
        provider: "vercel",
        label: "Vercel",
        authMethod: "pat",
        accessToken: "vc_tok_sub_3333",
      },
    });

    await syncWorkspaceInfrastructure({
      workspaceId: ws,
      actorUserId: actor,
      ipAddress: null,
      userAgent: null,
    });

    const launchcraft = (await listWorkspaceDomains(ws, {})).find(
      (d) => d.fqdn === "launchcraft.dev",
    )!;

    // Activate Cloudflare zone first
    const cfJob = await startCloudflareProtectionJob({
      workspaceId: ws,
      domainId: launchcraft.id,
      actorUserId: actor,
      ipAddress: null,
      userAgent: null,
    });
    await approveAndResumeCloudflareProtection({
      workspaceId: ws,
      jobId: cfJob.id,
      actorUserId: actor,
      ipAddress: null,
      userAgent: null,
    });

    const { projects } = await listWorkspaceVercelProjects(ws);
    const acmeWeb = projects.find((p) => p.name === "acme-web")!;
    const acmeApi = projects.find((p) => p.name === "acme-api")!;

    // 1. Provision app.launchcraft.dev -> acme-web
    const created = await createSubdomainWorkflow({
      workspaceId: ws,
      domainId: launchcraft.id,
      label: "app",
      vercelProjectId: acmeWeb.id,
      actorUserId: actor,
      ipAddress: "127.0.0.1",
      userAgent: "vitest",
    });

    expect(created.fqdn).toBe("app.launchcraft.dev");
    expect(created.targetType).toBe("CNAME");
    expect(created.targetValue).toBe("cname.vercel-dns.com");
    expect(created.vercelProjectName).toBe("acme-web");
    expect(created.dnsVerified).toBe(true);
    expect(created.sslStatus).toBe("active");
    expect(created.status).toBe("active");

    // 2. Duplicate subdomain prevention
    await expect(
      createSubdomainWorkflow({
        workspaceId: ws,
        domainId: launchcraft.id,
        label: "app",
        vercelProjectId: acmeWeb.id,
        actorUserId: actor,
        ipAddress: null,
        userAgent: null,
      }),
    ).rejects.toThrow(/Duplicate subdomain/);

    // 3. Collision against existing www CNAME DNS record on launchcraft.dev
    await expect(
      createSubdomainWorkflow({
        workspaceId: ws,
        domainId: launchcraft.id,
        label: "www",
        vercelProjectId: acmeWeb.id,
        actorUserId: actor,
        ipAddress: null,
        userAgent: null,
      }),
    ).rejects.toThrow(/conflicts with an existing/);

    // 4. Reassign app.launchcraft.dev to acme-api
    const reassigned = await reassignSubdomainWorkflow({
      workspaceId: ws,
      subdomainId: created.id,
      vercelProjectId: acmeApi.id,
      actorUserId: actor,
      ipAddress: null,
      userAgent: null,
    });
    expect(reassigned.vercelProjectName).toBe("acme-api");
    expect(reassigned.status).toBe("active");

    // 5. Explicit re-verify
    const verified = await verifySubdomainWorkflow({
      workspaceId: ws,
      subdomainId: created.id,
    });
    expect(verified.status).toBe("active");

    // 6. Safe deletion preserves MX/SPF records on launchcraft.dev
    await deleteSubdomainWorkflow({
      workspaceId: ws,
      subdomainId: created.id,
      actorUserId: actor,
      ipAddress: null,
      userAgent: null,
    });
    const remaining = await listWorkspaceSubdomains(ws);
    expect(remaining).toHaveLength(0);

    const detail = await getWorkspaceDomainDetail(ws, launchcraft.id);
    expect(detail!.dnsRecords.some((r) => r.recordType === "MX")).toBe(true);
    expect(detail!.dnsRecords.some((r) => r.recordType === "TXT")).toBe(true);
  });
});
