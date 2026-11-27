import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  decryptCredentialPayload,
  encryptCredentialPayload,
} from "@/lib/crypto/vault";

describe("Credential Vault (AES-256-GCM + HKDF + AAD)", () => {
  const prevMaster1 = process.env.DOMYN_MASTER_KEY;
  const prevMaster2 = process.env.DOMYN_MASTER_KEY_V2;

  beforeEach(() => {
    process.env.DOMYN_MASTER_KEY = crypto.randomBytes(32).toString("base64");
    process.env.DOMYN_MASTER_KEY_V2 = crypto.randomBytes(32).toString("base64");
  });

  afterEach(() => {
    process.env.DOMYN_MASTER_KEY = prevMaster1;
    process.env.DOMYN_MASTER_KEY_V2 = prevMaster2;
  });

  it("encrypts and decrypts credentials with AAD context and unique IVs", () => {
    const context = {
      workspaceId: "ws-alpha",
      connectionId: "conn-123",
      provider: "cloudflare",
    };
    const payload = { apiToken: "cf_secret_token_987654321", accountId: "acc_1" };

    const env1 = encryptCredentialPayload(payload, context);
    const env2 = encryptCredentialPayload(payload, context);

    expect(env1.ivB64).not.toBe(env2.ivB64);
    expect(env1.ciphertextB64).not.toContain("cf_secret_token");

    const decrypted = decryptCredentialPayload<typeof payload>(env1, context);
    expect(decrypted).toEqual(payload);
  });

  it("fails decryption if workspaceId, connectionId, or provider AAD is tampered", () => {
    const context = {
      workspaceId: "ws-alpha",
      connectionId: "conn-123",
      provider: "cloudflare",
    };
    const env = encryptCredentialPayload({ apiToken: "secret-abc" }, context);

    expect(() =>
      decryptCredentialPayload(env, { ...context, workspaceId: "ws-beta" }),
    ).toThrow();
    expect(() =>
      decryptCredentialPayload(env, { ...context, connectionId: "conn-999" }),
    ).toThrow();
    expect(() =>
      decryptCredentialPayload(env, { ...context, provider: "vercel" }),
    ).toThrow();
  });

  it("supports key rotation versions", () => {
    const context = {
      workspaceId: "ws-alpha",
      connectionId: "conn-rot",
      provider: "vercel",
    };
    const envV2 = encryptCredentialPayload({ token: "vercel_tok_v2" }, context, 2);
    expect(envV2.keyVersion).toBe(2);
    expect(decryptCredentialPayload(envV2, context)).toEqual({ token: "vercel_tok_v2" });
  });
});
