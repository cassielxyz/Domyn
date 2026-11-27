import crypto from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createIsolatedTestDb, setTestDbOverride } from "@/db";
import {
  connectWorkspaceProvider,
  disconnectWorkspaceProvider,
  listWorkspaceConnections,
  reconnectStoredProviderConnection,
  verifyStoredProviderConnection,
} from "@/lib/providers/connections";
import { loadDecryptedProviderConnection } from "@/lib/providers/registry";

describe("Provider Connection Lifecycle & Vault Isolation", () => {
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

  it("encrypts credentials, never leaks secrets in sanitized list, supports verify/reconnect/disconnect", async () => {
    const rawSecret = "cf_super_secret_token_do_not_leak_9911";
    const conn = await connectWorkspaceProvider({
      workspaceId: "ws_phase2",
      actorUserId: "usr_admin",
      ipAddress: "127.0.0.1",
      userAgent: "vitest",
      input: {
        provider: "cloudflare",
        label: "Cloudflare Edge",
        apiToken: rawSecret,
      },
    });

    expect(conn.status).toBe("connected");
    expect(conn.maskedPreview).toBe("cf_••••9911");
    expect(JSON.stringify(conn)).not.toContain(rawSecret);

    const list = await listWorkspaceConnections("ws_phase2");
    expect(list).toHaveLength(1);
    expect(JSON.stringify(list)).not.toContain(rawSecret);

    // Server-side decryption recovers full credential under workspace AAD
    const loaded = await loadDecryptedProviderConnection("ws_phase2", conn.id);
    expect(loaded.credentials.provider).toBe("cloudflare");
    if (loaded.credentials.provider === "cloudflare") {
      expect(loaded.credentials.apiToken).toBe(rawSecret);
    }

    // Cross-workspace access fails cleanly
    await expect(
      loadDecryptedProviderConnection("ws_other", conn.id),
    ).rejects.toThrow();

    // Verify & Reconnect with expiring token
    const verified = await verifyStoredProviderConnection({
      workspaceId: "ws_phase2",
      connectionId: conn.id,
      actorUserId: "usr_admin",
      ipAddress: null,
      userAgent: null,
    });
    expect(verified.status).toBe("connected");

    const reconnected = await reconnectStoredProviderConnection({
      workspaceId: "ws_phase2",
      connectionId: conn.id,
      actorUserId: "usr_admin",
      ipAddress: null,
      userAgent: null,
      input: {
        provider: "cloudflare",
        label: "Cloudflare Rotated",
        apiToken: "cf_expiring_token_7788",
      },
    });
    expect(reconnected.label).toBe("Cloudflare Rotated");
    expect(reconnected.status).toBe("expiring");
    expect(reconnected.maskedPreview).toBe("cf_••••7788");

    // Disconnect deletes connection and encrypted credential
    await disconnectWorkspaceProvider({
      workspaceId: "ws_phase2",
      connectionId: conn.id,
      actorUserId: "usr_admin",
      ipAddress: null,
      userAgent: null,
    });
    expect(await listWorkspaceConnections("ws_phase2")).toHaveLength(0);
  });

  it("rejects Namecheap IP whitelist errors cleanly without storing credential", async () => {
    await expect(
      connectWorkspaceProvider({
        workspaceId: "ws_phase2",
        actorUserId: "usr_admin",
        ipAddress: null,
        userAgent: null,
        input: {
          provider: "namecheap",
          label: "Namecheap Blocked",
          environment: "production",
          apiUser: "acme",
          apiKey: "nc_valid_key",
          clientIp: "192.0.2.99",
        },
      }),
    ).rejects.toThrow(/whitelist/i);

    expect(await listWorkspaceConnections("ws_phase2")).toHaveLength(0);
  });
});
