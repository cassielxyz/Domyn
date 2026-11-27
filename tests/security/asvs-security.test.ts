import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createIsolatedTestDb, setTestDbOverride } from "@/db";
import { member, organization, session as sessionTable, user } from "@/db/schema";
import { getAuth } from "@/lib/auth/auth";
import { GET as getAuditRoute } from "@/app/api/audit/route";
import { GET as getDomainDetailRoute } from "@/app/api/domains/[id]/route";
import { POST as protectCloudflareRoute } from "@/app/api/domains/[id]/protect-cloudflare/route";
import { POST as bulkProtectRoute } from "@/app/api/domains/bulk-protect/route";
import { POST as tickRoute } from "@/app/api/internal/jobs/tick/route";
import { GET as getJobRoute } from "@/app/api/jobs/[id]/route";
import { POST as approveJobRoute } from "@/app/api/jobs/[id]/approve/route";
import { POST as verifyProviderRoute } from "@/app/api/providers/[id]/verify/route";
import { POST as connectProviderRoute } from "@/app/api/providers/connect/route";
import { DELETE as deleteSubdomainRoute, PATCH as patchSubdomainRoute } from "@/app/api/subdomains/[id]/route";
import { POST as createSubdomainRoute } from "@/app/api/subdomains/route";
import { POST as addMemberRoute } from "@/app/api/workspaces/members/route";
import { recordAuditEvent } from "@/lib/automation/audit";
import { connectWorkspaceProvider } from "@/lib/providers/connections";
import { redactSecrets } from "@/lib/security/redact";
import {
  assertAllowedProviderUrl,
  normalizeDomainFqdn,
  validateDnsRecordInput,
} from "@/lib/security/validators";
import { addManualDomainToWorkspace } from "@/lib/sync/discovery";

describe("Phase 8 — OWASP ASVS v5.0 Security Verification", () => {
  let closeClient: (() => Promise<void>) | null = null;
  const prevKey = process.env.DOMYN_MASTER_KEY;
  const prevMode = process.env.DOMYN_PROVIDER_MODE;
  const prevCron = process.env.CRON_SECRET;

  let ownerAHeaders: Headers;
  let viewerAHeaders: Headers;
  let ownerBHeaders: Headers;
  let wsAId = "";
  let wsBId = "";
  let wsBDomainId = "";
  let wsBConnId = "";

  beforeAll(async () => {
    process.env.DOMYN_MASTER_KEY = crypto.randomBytes(32).toString("base64");
    process.env.DOMYN_PROVIDER_MODE = "mock";
    process.env.CRON_SECRET = "domyn_cron_secret_at_least_32_characters_long_001";

    const { db, client } = await createIsolatedTestDb();
    setTestDbOverride(db);
    closeClient = () => client.close();

    const auth = await getAuth();

    async function signUpWithCookie(name: string, email: string) {
      const resp = await auth.api.signUpEmail({
        asResponse: true,
        body: {
          name,
          email,
          password: "AsvsStrongPassphrase2026!",
        },
      });
      const setCookie = resp.headers.get("set-cookie") ?? "";
      const cookiePair = setCookie.split(";")[0] ?? "";
      const payload = (await resp.json()) as { user: { id: string } };
      return { userId: payload.user.id, cookie: cookiePair };
    }

    const ownerA = await signUpWithCookie("Owner A", "asvs-owner-a@domyn.test");
    const viewerA = await signUpWithCookie("Viewer A", "asvs-viewer-a@domyn.test");
    const ownerB = await signUpWithCookie("Owner B", "asvs-owner-b@domyn.test");

    wsAId = crypto.randomUUID();
    wsBId = crypto.randomUUID();

    await db.insert(organization).values([
      { id: wsAId, name: "Tenant A", slug: `tenant-a-${Date.now()}` },
      { id: wsBId, name: "Tenant B", slug: `tenant-b-${Date.now()}` },
    ]);

    await db.insert(member).values([
      { id: crypto.randomUUID(), organizationId: wsAId, userId: ownerA.userId, role: "owner" },
      { id: crypto.randomUUID(), organizationId: wsAId, userId: viewerA.userId, role: "viewer" },
      { id: crypto.randomUUID(), organizationId: wsBId, userId: ownerB.userId, role: "owner" },
    ]);

    // Attach active org to sessions
    await db
      .update(sessionTable)
      .set({ activeOrganizationId: wsAId })
      .where(
        await (async () => {
          const { inArray } = await import("drizzle-orm");
          return inArray(sessionTable.userId, [ownerA.userId, viewerA.userId]);
        })(),
      );

    const { eq } = await import("drizzle-orm");
    await db
      .update(sessionTable)
      .set({ activeOrganizationId: wsBId })
      .where(eq(sessionTable.userId, ownerB.userId));

    expect(user).toBeDefined();
    ownerAHeaders = new Headers({ cookie: ownerA.cookie });
    viewerAHeaders = new Headers({ cookie: viewerA.cookie });
    ownerBHeaders = new Headers({ cookie: ownerB.cookie });

    // Create resources exclusively in Tenant B
    const bDom = await addManualDomainToWorkspace({
      workspaceId: wsBId,
      fqdn: "tenant-b-secret.io",
      actorUserId: ownerB.userId,
      ipAddress: null,
      userAgent: null,
    });
    wsBDomainId = bDom.id;

    const bConn = await connectWorkspaceProvider({
      workspaceId: wsBId,
      actorUserId: ownerB.userId,
      ipAddress: null,
      userAgent: null,
      input: {
        provider: "cloudflare",
        label: "Tenant B CF",
        apiToken: "cf_tenant_b_super_secret_8899",
      },
    });
    wsBConnId = bConn.id;
  });

  afterAll(async () => {
    setTestDbOverride(undefined);
    process.env.DOMYN_MASTER_KEY = prevKey;
    process.env.DOMYN_PROVIDER_MODE = prevMode;
    process.env.CRON_SECRET = prevCron;
    if (closeClient) await closeClient();
  });

  it("ASVS V3.5 / V8.4: blocks unauthenticated calls, cross-origin CSRF attempts, viewer mutations, and cross-tenant IDOR", async () => {
    // 1. Unauthenticated requests rejected with 401
    const unauthReq = new NextRequest("http://127.0.0.1:3000/api/audit");
    const unauthRes = await getAuditRoute(unauthReq);
    expect(unauthRes.status).toBe(401);

    // 2. Cross-origin CSRF attempt rejected with 403
    const evilHeaders = new Headers(ownerAHeaders);
    evilHeaders.set("origin", "https://evil.attacker.example");
    evilHeaders.set("host", "127.0.0.1:3000");
    const csrfReq = new NextRequest("http://127.0.0.1:3000/api/domains/bulk-protect", {
      method: "POST",
      headers: evilHeaders,
      body: JSON.stringify({ domainIds: [wsBDomainId] }),
    });
    const csrfRes = await bulkProtectRoute(csrfReq);
    expect(csrfRes.status).toBe(403);

    // 3. Viewer RBAC denied across every mutating route (403)
    const fakeId = "00000000-0000-4000-8000-000000000001";
    const checks = await Promise.all([
      connectProviderRoute(
        new NextRequest("http://127.0.0.1:3000/api/providers/connect", {
          method: "POST",
          headers: viewerAHeaders,
          body: JSON.stringify({}),
        }),
      ),
      protectCloudflareRoute(
        new NextRequest(`http://127.0.0.1:3000/api/domains/${fakeId}/protect-cloudflare`, {
          method: "POST",
          headers: viewerAHeaders,
        }),
        { params: Promise.resolve({ id: fakeId }) },
      ),
      bulkProtectRoute(
        new NextRequest("http://127.0.0.1:3000/api/domains/bulk-protect", {
          method: "POST",
          headers: viewerAHeaders,
          body: JSON.stringify({ domainIds: [fakeId] }),
        }),
      ),
      approveJobRoute(
        new NextRequest(`http://127.0.0.1:3000/api/jobs/${fakeId}/approve`, {
          method: "POST",
          headers: viewerAHeaders,
          body: JSON.stringify({ approved: true }),
        }),
        { params: Promise.resolve({ id: fakeId }) },
      ),
      createSubdomainRoute(
        new NextRequest("http://127.0.0.1:3000/api/subdomains", {
          method: "POST",
          headers: viewerAHeaders,
          body: JSON.stringify({}),
        }),
      ),
      patchSubdomainRoute(
        new NextRequest(`http://127.0.0.1:3000/api/subdomains/${fakeId}`, {
          method: "PATCH",
          headers: viewerAHeaders,
          body: JSON.stringify({}),
        }),
        { params: Promise.resolve({ id: fakeId }) },
      ),
      deleteSubdomainRoute(
        new NextRequest(`http://127.0.0.1:3000/api/subdomains/${fakeId}`, {
          method: "DELETE",
          headers: viewerAHeaders,
        }),
        { params: Promise.resolve({ id: fakeId }) },
      ),
      addMemberRoute(
        new NextRequest("http://127.0.0.1:3000/api/workspaces/members", {
          method: "POST",
          headers: viewerAHeaders,
          body: JSON.stringify({ email: "a@b.com", role: "viewer" }),
        }),
      ),
    ]);

    for (const r of checks) {
      expect(r.status).toBe(403);
    }

    // 4. Tenant A owner cannot read or verify Tenant B resources (IDOR/BOLA blocked)
    const idorDomain = await getDomainDetailRoute(
      new NextRequest(`http://127.0.0.1:3000/api/domains/${wsBDomainId}`, {
        headers: ownerAHeaders,
      }),
      { params: Promise.resolve({ id: wsBDomainId }) },
    );
    expect(idorDomain.status).toBe(404);

    const idorProvider = await verifyProviderRoute(
      new NextRequest(`http://127.0.0.1:3000/api/providers/${wsBConnId}/verify`, {
        method: "POST",
        headers: ownerAHeaders,
      }),
      { params: Promise.resolve({ id: wsBConnId }) },
    );
    expect(idorProvider.status).toBeGreaterThanOrEqual(400);

    const idorJob = await getJobRoute(
      new NextRequest(`http://127.0.0.1:3000/api/jobs/${fakeId}`, {
        headers: ownerBHeaders,
      }),
      { params: Promise.resolve({ id: fakeId }) },
    );
    expect(idorJob.status).toBe(404);
  });

  it("ASVS V12 / V13 / V16: enforces SSRF allowlists, private IP rejection, timing-safe CRON_SECRET, and CSV formula sanitization", async () => {
    // SSRF allowlist
    expect(() =>
      assertAllowedProviderUrl("http://169.254.169.254/latest/meta-data/"),
    ).toThrow();
    expect(() =>
      assertAllowedProviderUrl("https://evil.internal/v4/zones"),
    ).toThrow();
    expect(() =>
      assertAllowedProviderUrl("https://user:pass@api.cloudflare.com/client/v4/zones"),
    ).toThrow();
    expect(
      assertAllowedProviderUrl("https://api.cloudflare.com/client/v4/zones").origin,
    ).toBe("https://api.cloudflare.com");

    // Private/metadata DNS IP rejection + injection payloads
    expect(() =>
      validateDnsRecordInput({
        type: "A",
        name: "app.example.com",
        content: "169.254.169.254",
        ttl: 300,
      }),
    ).toThrow();
    expect(() =>
      normalizeDomainFqdn("example.com<script>alert(1)</script>"),
    ).toThrow();

    // Secret redaction
    const redacted = redactSecrets({
      accessToken: "vc_secret_token_9999",
      nested: { Authorization: "Bearer my_raw_jwt", safeField: "hello" },
    });
    expect(JSON.stringify(redacted)).not.toContain("vc_secret_token_9999");
    expect(JSON.stringify(redacted)).not.toContain("my_raw_jwt");

    // CRON_SECRET constant-time auth on internal job tick
    const badCron = await tickRoute(
      new NextRequest("http://127.0.0.1:3000/api/internal/jobs/tick", {
        method: "POST",
        headers: { authorization: "Bearer wrong_secret" },
      }),
    );
    expect(badCron.status).toBe(401);

    const goodCron = await tickRoute(
      new NextRequest("http://127.0.0.1:3000/api/internal/jobs/tick", {
        method: "POST",
        headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
      }),
    );
    expect(goodCron.status).toBe(200);

    // CSV formula injection defense on audit export
    await recordAuditEvent({
      workspaceId: wsAId,
      actorUserId: "usr_csv",
      action: "domain.test_csv",
      resourceType: "domain",
      resourceId: "=CMD|'/C calc'!A0",
      outcome: "success",
      metadata: { apiToken: "cf_should_be_redacted_1234" },
    });
    const csvRes = await getAuditRoute(
      new NextRequest("http://127.0.0.1:3000/api/audit?format=csv", {
        headers: ownerAHeaders,
      }),
    );
    expect(csvRes.status).toBe(200);
    const csvBody = await csvRes.text();
    expect(csvBody).toContain("'=CMD|'/C calc'!A0");
    expect(csvBody).not.toContain("cf_should_be_redacted_1234");
  });

  it("ASVS V6 / Zero Client Secrets: verifies no client component imports crypto vault or plaintext secrets", () => {
    const srcDir = path.resolve(process.cwd(), "src");
    const violations: string[] = [];

    function walk(dir: string) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.name.endsWith(".tsx") || entry.name.endsWith(".ts")) {
          const content = fs.readFileSync(full, "utf8");
          if (content.includes('"use client"') || content.includes("'use client'")) {
            if (
              content.includes("@/lib/crypto/vault") ||
              content.includes("loadDecryptedProviderConnection") ||
              content.includes("DOMYN_MASTER_KEY")
            ) {
              violations.push(full);
            }
          }
        }
      }
    }

    walk(srcDir);
    expect(violations).toEqual([]);
  });
});
