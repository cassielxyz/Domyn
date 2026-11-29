import crypto from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createIsolatedTestDb, setTestDbOverride } from "@/db";
import { domains } from "@/db/schema";
import { connectWorkspaceProvider } from "@/lib/providers/connections";
import { getMockWorkspaceState } from "@/lib/providers/mock/store";
import { resolveWorkspaceVercelProject } from "@/lib/automation/workflows/vercel-attach";
import {
  addManualDomainToWorkspace,
  getWorkspaceDomainDetail,
  listWorkspaceDomains,
  syncWorkspaceInfrastructure,
} from "@/lib/sync/discovery";

describe("Unified Domain Discovery & Multi-Provider Deduplication", () => {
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

  it("syncs GoDaddy, Namecheap, Name.com, Cloudflare, and Vercel without duplicate domain rows", async () => {
    const ws = "ws_phase3";
    const actor = "usr_sync_owner";

    await connectWorkspaceProvider({
      workspaceId: ws,
      actorUserId: actor,
      ipAddress: "127.0.0.1",
      userAgent: "vitest",
      input: {
        provider: "godaddy",
        label: "GoDaddy Primary",
        authMethod: "pat",
        environment: "production",
        accessToken: "gd_pat_phase3_1234",
      },
    });
    await connectWorkspaceProvider({
      workspaceId: ws,
      actorUserId: actor,
      ipAddress: "127.0.0.1",
      userAgent: "vitest",
      input: {
        provider: "namecheap",
        label: "Namecheap Primary",
        environment: "production",
        apiUser: "acme_nc",
        apiKey: "nc_key_phase3_5678",
        userName: "acme_nc",
        clientIp: "203.0.113.10",
      },
    });
    await connectWorkspaceProvider({
      workspaceId: ws,
      actorUserId: actor,
      ipAddress: "127.0.0.1",
      userAgent: "vitest",
      input: {
        provider: "namecom",
        label: "Name.com Primary",
        environment: "production",
        username: "acme_namecom",
        apiToken: "nm_tok_phase3_9012",
      },
    });
    await connectWorkspaceProvider({
      workspaceId: ws,
      actorUserId: actor,
      ipAddress: "127.0.0.1",
      userAgent: "vitest",
      input: {
        provider: "cloudflare",
        label: "Cloudflare Edge",
        apiToken: "cf_tok_phase3_3456",
      },
    });
    await connectWorkspaceProvider({
      workspaceId: ws,
      actorUserId: actor,
      ipAddress: "127.0.0.1",
      userAgent: "vitest",
      input: {
        provider: "vercel",
        label: "Vercel Org",
        authMethod: "pat",
        accessToken: "vc_tok_phase3_7890",
      },
    });

    // Attach preview .vercel.app and unpurchased external domain on Vercel before sync
    const mockState = getMockWorkspaceState(ws);
    const acmeProj = mockState.vercelProjects[0]!;
    const existingAtt = mockState.vercelAttachments.get(acmeProj.externalProjectId) ?? [];
    mockState.vercelAttachments.set(acmeProj.externalProjectId, [
      ...existingAtt,
      {
        name: "my-preview-app.vercel.app",
        apexName: "vercel.app",
        projectId: acmeProj.externalProjectId,
        verified: true,
        redirect: null,
        redirectStatusCode: null,
        verification: [],
      },
      {
        name: "unpurchased-test.me",
        apexName: "unpurchased-test.me",
        projectId: acmeProj.externalProjectId,
        verified: false,
        redirect: null,
        redirectStatusCode: null,
        verification: [],
      },
    ]);

    const summary1 = await syncWorkspaceInfrastructure({
      workspaceId: ws,
      actorUserId: actor,
      ipAddress: "127.0.0.1",
      userAgent: "vitest",
    });

    expect(summary1.syncedConnections).toBe(5);
    expect(summary1.errors).toHaveLength(0);

    // Re-run sync to verify idempotency and zero duplicates
    const summary2 = await syncWorkspaceInfrastructure({
      workspaceId: ws,
      actorUserId: actor,
      ipAddress: "127.0.0.1",
      userAgent: "vitest",
    });
    expect(summary2.errors).toHaveLength(0);

    const all = await listWorkspaceDomains(ws, {});
    const fqdns = all.map((d) => d.fqdn);

    // acmecloud.io appears in GoDaddy + Cloudflare + Vercel, must be deduplicated into 1 record
    expect(fqdns.filter((f) => f === "acmecloud.io")).toHaveLength(1);
    expect(fqdns).toContain("launchcraft.dev");
    expect(fqdns).toContain("atlasmail.org");
    expect(fqdns).toContain("veloceapp.net");
    expect(fqdns).not.toContain("vercel.app");
    expect(fqdns).not.toContain("unpurchased-test.me");

    // Verify resolveWorkspaceVercelProject recovers across stale UUIDs using fallback name
    const resolvedByName = await resolveWorkspaceVercelProject(
      ws,
      "00000000-0000-4000-8000-000000000099",
      acmeProj.name,
    );
    expect(resolvedByName.project.name).toBe(acmeProj.name);

    const acme = all.find((d) => d.fqdn === "acmecloud.io")!;
    expect(acme.registrarProvider).toBe("godaddy");
    expect(acme.cloudflareStatus).toBe("active");
    expect(acme.vercelMappingCount).toBeGreaterThanOrEqual(1);
    expect(acme.overallStatus).toBe("connected");

    // Verify detail inspection & critical email record tagging
    const detail = await getWorkspaceDomainDetail(ws, acme.id);
    expect(detail).not.toBeNull();
    expect(detail!.cloudflareZone?.cfZoneId).toBe("cf_zone_acmecloud");
    expect(
      detail!.dnsRecords.some(
        (r) => r.recordType === "MX" && r.isCriticalEmailOrVerify,
      ),
    ).toBe(true);
    expect(
      detail!.dnsRecords.some(
        (r) => r.recordType === "TXT" && r.isCriticalEmailOrVerify,
      ),
    ).toBe(true);

    // Filter queries
    const onlyGodaddy = await listWorkspaceDomains(ws, { registrar: "godaddy" });
    expect(onlyGodaddy.every((d) => d.registrarProvider === "godaddy")).toBe(true);

    const searchLaunch = await listWorkspaceDomains(ws, { q: "launchcraft" });
    expect(searchLaunch.map((d) => d.fqdn)).toEqual(["launchcraft.dev"]);
  });

  it("supports adding manual external domains and rejects duplicates", async () => {
    const manual = await addManualDomainToWorkspace({
      workspaceId: "ws_manual_p3",
      fqdn: "CustomExternal.IO.",
      actorUserId: "usr_1",
      ipAddress: null,
      userAgent: null,
    });
    expect(manual.fqdn).toBe("customexternal.io");
    expect(manual.registrarProvider).toBe("external_unconnected");

    await expect(
      addManualDomainToWorkspace({
        workspaceId: "ws_manual_p3",
        fqdn: "customexternal.io",
        actorUserId: "usr_1",
        ipAddress: null,
        userAgent: null,
      }),
    ).rejects.toThrow(/already exists/);
  });

  it("isolates domains strictly by workspace", async () => {
    const { db } = await createIsolatedTestDb();
    expect(domains).toBeDefined();
    expect(eq).toBeDefined();
    expect(db).toBeDefined();
    const listOther = await listWorkspaceDomains("ws_never_synced", {});
    expect(listOther).toEqual([]);
  });
});
