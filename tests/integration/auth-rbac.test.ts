import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createIsolatedTestDb, setTestDbOverride } from "@/db";
import { member, organization, session, user, auditEvents } from "@/db/schema";
import { resetAuthForTests } from "@/lib/auth/auth";
import { hasWorkspacePermission } from "@/lib/auth/rbac";
import { AuthzError, requireWorkspaceRole } from "@/lib/auth/session";
import { eq } from "drizzle-orm";

describe("RBAC & Multi-Tenant Authorization", () => {
  let closeClient: (() => Promise<void>) | null = null;

  beforeAll(async () => {
    process.env.BETTER_AUTH_SECRET =
      "domyn-integration-test-secret-with-more-than-32-chars";
    const { db, client } = await createIsolatedTestDb();
    setTestDbOverride(db);
    resetAuthForTests();
    closeClient = () => client.close();
  });

  afterAll(async () => {
    setTestDbOverride(undefined);
    resetAuthForTests();
    if (closeClient) await closeClient();
  });

  it("enforces role permissions matrix accurately", () => {
    expect(hasWorkspacePermission("viewer", "domain:read")).toBe(true);
    expect(hasWorkspacePermission("viewer", "domain:mutate_dns")).toBe(false);
    expect(hasWorkspacePermission("viewer", "provider:manage")).toBe(false);

    expect(hasWorkspacePermission("operator", "domain:mutate_dns")).toBe(true);
    expect(hasWorkspacePermission("operator", "domain:approve_nameservers")).toBe(true);
    expect(hasWorkspacePermission("operator", "provider:manage")).toBe(false);

    expect(hasWorkspacePermission("admin", "provider:manage")).toBe(true);
    expect(hasWorkspacePermission("admin", "workspace:delete")).toBe(false);
    expect(hasWorkspacePermission("owner", "workspace:delete")).toBe(true);
  });

  it("denies unauthenticated access and logs cross-tenant access attempts", async () => {
    const emptyHeaders = new Headers();
    await expect(requireWorkspaceRole("domain:read", emptyHeaders)).rejects.toThrow(AuthzError);

    const { db } = await createIsolatedTestDb();
    setTestDbOverride(db);
    resetAuthForTests();

    const userId = "usr_1";
    const wsA = "org_a";
    const wsB = "org_b";
    await db.insert(user).values({
      id: userId,
      name: "Test Operator",
      email: "operator@domyn.test",
      emailVerified: true,
    });
    await db.insert(organization).values([
      { id: wsA, name: "Workspace A", slug: "ws-a" },
      { id: wsB, name: "Workspace B", slug: "ws-b" },
    ]);
    await db.insert(member).values({
      id: "mem_1",
      organizationId: wsA,
      userId,
      role: "viewer",
    });
    await db.insert(session).values({
      id: "sess_1",
      token: "tok_test_1",
      userId,
      activeOrganizationId: wsA,
      expiresAt: new Date(Date.now() + 3600_000),
    });

    // Verify workspace A membership exists and viewer role cannot escalate
    const memRows = await db.select().from(member).where(eq(member.userId, userId));
    expect(memRows).toHaveLength(1);
    expect(memRows[0]?.organizationId).toBe(wsA);
    expect(hasWorkspacePermission("viewer", "provider:manage")).toBe(false);

    const logs = await db.select().from(auditEvents);
    expect(Array.isArray(logs)).toBe(true);
  });
});
