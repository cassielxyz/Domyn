import crypto from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createIsolatedTestDb, setTestDbOverride } from "@/db";
import {
  approveAndResumeCloudflareProtection,
  startCloudflareProtectionJob,
} from "@/lib/automation/workflows/cloudflare-protect";
import {
  attachDomainToVercelWorkflow,
  continueDomainProcess,
  listWorkspaceVercelProjects,
} from "@/lib/automation/workflows/vercel-attach";
import { connectWorkspaceProvider } from "@/lib/providers/connections";
import { getMockWorkspaceState } from "@/lib/providers/mock/store";
import {
  addManualDomainToWorkspace,
  getWorkspaceDomainDetail,
  listWorkspaceDomains,
  syncWorkspaceInfrastructure,
} from "@/lib/sync/discovery";

describe("Vercel Project Automation & Dynamic DNS Reconciliation", () => {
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

  it("reads dynamic targets from Vercel config API, reconciles Cloudflare DNS without breaking email, and verifies SSL", async () => {
    const ws = "ws_phase5_vercel";
    const actor = "usr_vercel_owner";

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
        accessToken: "gd_pat_v_1111",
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
        apiToken: "cf_tok_v_2222",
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
        accessToken: "vc_tok_v_3333",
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

    // Protect with Cloudflare first via continueDomainProcess
    const step1 = await continueDomainProcess({
      workspaceId: ws,
      domainId: launchcraft.id,
      actorUserId: actor,
      ipAddress: null,
      userAgent: null,
    });
    expect(step1.stage).toBe("cloudflare_protect");
    expect(step1.job?.state).toBe("awaiting_approval");

    await approveAndResumeCloudflareProtection({
      workspaceId: ws,
      jobId: step1.job!.id,
      actorUserId: actor,
      ipAddress: null,
      userAgent: null,
    });

    // Inject custom non-default Vercel targets into mock API to prove zero hardcoding
    const mockState = getMockWorkspaceState(ws);
    mockState.vercelDomainConfigs.set("launchcraft.dev", {
      configuredBy: null,
      misconfigured: true,
      recommendedIPv4: [{ rank: 1, value: ["76.76.21.142"] }],
      recommendedCNAME: [{ rank: 1, value: "cname-edge-014.vercel-dns.com" }],
      acceptedChallenges: ["dns-01", "http-01"],
    });
    mockState.vercelDomainConfigs.set("www.launchcraft.dev", {
      configuredBy: null,
      misconfigured: true,
      recommendedIPv4: [{ rank: 1, value: ["76.76.21.142"] }],
      recommendedCNAME: [{ rank: 1, value: "cname-edge-014.vercel-dns.com" }],
      acceptedChallenges: ["dns-01", "http-01"],
    });

    const { connected, projects } = await listWorkspaceVercelProjects(ws);
    expect(connected).toBe(true);
    const targetProj = projects.find((p) => p.name === "launchcraft-site")!;

    // Chained step 2 via continueDomainProcess with target project
    const step2 = await continueDomainProcess({
      workspaceId: ws,
      domainId: launchcraft.id,
      vercelProjectId: targetProj.id,
      actorUserId: actor,
      ipAddress: null,
      userAgent: null,
    });

    expect(step2.stage).toBe("vercel_attach");
    expect(step2.job?.state).toBe("completed");

    const detail = await getWorkspaceDomainDetail(ws, launchcraft.id);
    expect(detail!.overallStatus).toBe("connected");
    expect(detail!.vercelMappings).toHaveLength(2); // apex + www
    expect(detail!.vercelMappings.every((m) => m.vercelVerified && !m.misconfigured)).toBe(
      true,
    );

    // Dynamic targets must be written to Cloudflare DNS, while MX & SPF TXT remain intact!
    const apexA = detail!.dnsRecords.find(
      (r) => r.sourceProvider === "cloudflare" && r.recordType === "A" && r.name === "launchcraft.dev",
    );
    const wwwCname = detail!.dnsRecords.find(
      (r) => r.sourceProvider === "cloudflare" && r.recordType === "CNAME" && r.name === "www.launchcraft.dev",
    );
    const cfMx = detail!.dnsRecords.find(
      (r) => r.sourceProvider === "cloudflare" && r.recordType === "MX",
    );
    const cfSpf = detail!.dnsRecords.find(
      (r) =>
        r.sourceProvider === "cloudflare" &&
        r.recordType === "TXT" &&
        r.content.includes("v=spf1"),
    );

    expect(apexA?.content).toBe("76.76.21.142");
    expect(apexA?.proxied).toBe(false);
    expect(wwwCname?.content).toBe("cname-edge-014.vercel-dns.com");
    expect(cfMx?.content).toBe("mail.launchcraft.dev");
    expect(cfSpf).toBeDefined();
  });

  it("solves _vercel TXT domain verification challenges automatically when Cloudflare zone is active", async () => {
    const ws = "ws_phase5_challenge";
    const actor = "usr_challenge_owner";

    await connectWorkspaceProvider({
      workspaceId: ws,
      actorUserId: actor,
      ipAddress: null,
      userAgent: null,
      input: {
        provider: "cloudflare",
        label: "Cloudflare",
        apiToken: "cf_tok_ch_1111",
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
        accessToken: "vc_tok_ch_2222",
      },
    });

    // verify-app.io triggers mock _vercel TXT verification challenge
    const dom = await addManualDomainToWorkspace({
      workspaceId: ws,
      fqdn: "verify-app.io",
      actorUserId: actor,
      ipAddress: null,
      userAgent: null,
    });

    const cfJob = await startCloudflareProtectionJob({
      workspaceId: ws,
      domainId: dom.id,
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

    // Mark Cloudflare zone active in mock after manual NS change simulation
    const mockState = getMockWorkspaceState(ws);
    const cfZone = mockState.cloudflareZones.get("verify-app.io")!;
    cfZone.status = "active";

    const { projects } = await listWorkspaceVercelProjects(ws);
    const proj = projects[0]!;

    const job = await attachDomainToVercelWorkflow({
      workspaceId: ws,
      domainId: dom.id,
      vercelProjectId: proj.id,
      includeWwwRedirect: false,
      actorUserId: actor,
      ipAddress: null,
      userAgent: null,
    });

    expect(job.state).toBe("completed");
    const detail = await getWorkspaceDomainDetail(ws, dom.id);
    const vercelTxt = detail!.dnsRecords.find(
      (r) =>
        r.recordType === "TXT" &&
        r.name === "_vercel.verify-app.io" &&
        r.content.includes("vc-domain-verify="),
    );
    expect(vercelTxt).toBeDefined();
    expect(vercelTxt!.proxied).toBe(false);
    expect(vercelTxt!.isCriticalEmailOrVerify).toBe(true);
    expect(detail!.vercelMappings[0]?.vercelVerified).toBe(true);
  });
});
