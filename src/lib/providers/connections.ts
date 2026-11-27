import crypto from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import {
  encryptedCredentials,
  providerConnections,
  type ConnectionStatus,
  type ProviderType,
} from "@/db/schema";
import {
  encryptCredentialPayload,
  getCurrentKeyVersion,
} from "@/lib/crypto/vault";
import { maskSecretPreview } from "@/lib/security/redact";
import { isValidIpv4 } from "@/lib/security/validators";
import { recordAuditEvent } from "@/lib/automation/audit";
import {
  loadDecryptedProviderConnection,
  verifyProviderCredentials,
} from "./registry";
import type { ProviderCredentialPayload } from "./types";

export const connectProviderSchema = z.discriminatedUnion("provider", [
  z.object({
    provider: z.literal("godaddy"),
    label: z.string().trim().min(2).max(100),
    environment: z.enum(["production", "sandbox"]).default("production"),
    authMethod: z.enum(["pat", "sso_key"]),
    accessToken: z.string().trim().optional(),
    apiKey: z.string().trim().optional(),
    apiSecret: z.string().trim().optional(),
  }),
  z.object({
    provider: z.literal("namecheap"),
    label: z.string().trim().min(2).max(100),
    environment: z.enum(["production", "sandbox"]).default("production"),
    apiUser: z.string().trim().min(1).max(120),
    apiKey: z.string().trim().min(4).max(256),
    userName: z.string().trim().max(120).optional(),
    clientIp: z
      .string()
      .trim()
      .refine((v) => isValidIpv4(v), "ClientIp must be a valid public IPv4 address."),
  }),
  z.object({
    provider: z.literal("namecom"),
    label: z.string().trim().min(2).max(100),
    environment: z.enum(["production", "sandbox"]).default("production"),
    username: z.string().trim().min(1).max(120),
    apiToken: z.string().trim().min(4).max(256),
  }),
  z.object({
    provider: z.literal("cloudflare"),
    label: z.string().trim().min(2).max(100),
    apiToken: z.string().trim().min(6).max(512),
    accountId: z.string().trim().max(128).optional(),
  }),
  z.object({
    provider: z.literal("vercel"),
    label: z.string().trim().min(2).max(100),
    authMethod: z.enum(["pat", "oauth"]).default("pat"),
    accessToken: z.string().trim().min(6).max(512),
    defaultTeamId: z.string().trim().max(128).optional(),
  }),
]);

export type ConnectProviderInput = z.infer<typeof connectProviderSchema>;

export interface SanitizedProviderConnection {
  id: string;
  provider: ProviderType;
  label: string;
  environment: string;
  authMethod: string;
  externalAccountId: string | null;
  externalAccountName: string | null;
  status: ConnectionStatus;
  scopes: string[];
  maskedPreview: string;
  tokenExpiresAt: string | null;
  lastVerifiedAt: string | null;
  lastSyncedAt: string | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  metadata: Record<string, unknown>;
}

function buildCredentialPayload(
  input: ConnectProviderInput,
): { payload: ProviderCredentialPayload; previewSource: string } {
  switch (input.provider) {
    case "godaddy": {
      if (input.authMethod === "pat" && !input.accessToken) {
        throw new Error("GoDaddy Personal Access Token is required.");
      }
      if (input.authMethod === "sso_key" && (!input.apiKey || !input.apiSecret)) {
        throw new Error("GoDaddy API Key and Secret are required.");
      }
      return {
        payload: {
          provider: "godaddy",
          environment: input.environment,
          authMethod: input.authMethod,
          accessToken: input.accessToken,
          apiKey: input.apiKey,
          apiSecret: input.apiSecret,
        },
        previewSource: input.accessToken ?? input.apiKey ?? "godaddy",
      };
    }
    case "namecheap":
      return {
        payload: {
          provider: "namecheap",
          environment: input.environment,
          authMethod: "api_key",
          apiUser: input.apiUser,
          apiKey: input.apiKey,
          userName: input.userName?.trim() || input.apiUser,
          clientIp: input.clientIp,
        },
        previewSource: input.apiKey,
      };
    case "namecom":
      return {
        payload: {
          provider: "namecom",
          environment: input.environment,
          authMethod: "basic",
          username: input.username,
          apiToken: input.apiToken,
        },
        previewSource: input.apiToken,
      };
    case "cloudflare":
      return {
        payload: {
          provider: "cloudflare",
          environment: "production",
          authMethod: "pat",
          apiToken: input.apiToken,
          accountId: input.accountId,
        },
        previewSource: input.apiToken,
      };
    case "vercel":
      return {
        payload: {
          provider: "vercel",
          environment: "production",
          authMethod: input.authMethod,
          accessToken: input.accessToken,
          defaultTeamId: input.defaultTeamId,
        },
        previewSource: input.accessToken,
      };
  }
}

function computeStatusFromVerification(
  tokenExpiresAt: Date | null,
): ConnectionStatus {
  if (!tokenExpiresAt) return "connected";
  const msLeft = tokenExpiresAt.getTime() - Date.now();
  if (msLeft <= 0) return "needs_reauth";
  if (msLeft <= 14 * 24 * 60 * 60 * 1000) return "expiring";
  return "connected";
}

export async function listWorkspaceConnections(
  workspaceId: string,
): Promise<SanitizedProviderConnection[]> {
  const db = await getDb();
  const rows = await db
    .select({
      conn: providerConnections,
      maskedPreview: encryptedCredentials.maskedPreview,
    })
    .from(providerConnections)
    .leftJoin(
      encryptedCredentials,
      eq(encryptedCredentials.connectionId, providerConnections.id),
    )
    .where(eq(providerConnections.workspaceId, workspaceId))
    .orderBy(desc(providerConnections.createdAt));

  return rows.map(({ conn, maskedPreview }) => ({
    id: conn.id,
    provider: conn.provider,
    label: conn.label,
    environment: conn.environment,
    authMethod: conn.authMethod,
    externalAccountId: conn.externalAccountId,
    externalAccountName: conn.externalAccountName,
    status: conn.status,
    scopes: conn.scopesJson,
    maskedPreview: maskedPreview ?? "••••",
    tokenExpiresAt: conn.tokenExpiresAt ? conn.tokenExpiresAt.toISOString() : null,
    lastVerifiedAt: conn.lastVerifiedAt ? conn.lastVerifiedAt.toISOString() : null,
    lastSyncedAt: conn.lastSyncedAt ? conn.lastSyncedAt.toISOString() : null,
    lastErrorCode: conn.lastErrorCode,
    lastErrorMessage: conn.lastErrorMessage,
    metadata: conn.metadataJson,
  }));
}

export async function connectWorkspaceProvider(options: {
  workspaceId: string;
  actorUserId: string;
  ipAddress: string | null;
  userAgent: string | null;
  input: ConnectProviderInput;
}): Promise<SanitizedProviderConnection> {
  const { payload, previewSource } = buildCredentialPayload(options.input);
  const verifyResult = await verifyProviderCredentials(payload);

  if (!verifyResult.valid) {
    await recordAuditEvent({
      workspaceId: options.workspaceId,
      actorUserId: options.actorUserId,
      action: "provider.connect_failed",
      resourceType: "provider",
      resourceId: options.input.provider,
      outcome: "failure",
      ipAddress: options.ipAddress,
      userAgent: options.userAgent,
      metadata: {
        provider: options.input.provider,
        errorCode: verifyResult.errorCode ?? "VERIFY_FAILED",
      },
    });
    throw new Error(
      verifyResult.errorMessage ?? `Could not verify ${options.input.provider} credentials.`,
    );
  }

  const db = await getDb();
  const connectionId = crypto.randomUUID();
  const keyVersion = getCurrentKeyVersion();
  const envelope = encryptCredentialPayload(
    payload as unknown as Record<string, unknown>,
    {
      workspaceId: options.workspaceId,
      connectionId,
      provider: options.input.provider,
    },
    keyVersion,
  );
  const now = new Date();
  const status = computeStatusFromVerification(verifyResult.tokenExpiresAt);
  const maskedPreview = maskSecretPreview(previewSource);

  await db.insert(providerConnections).values({
    id: connectionId,
    workspaceId: options.workspaceId,
    provider: options.input.provider,
    label: options.input.label,
    environment: payload.environment,
    authMethod: payload.authMethod,
    externalAccountId: verifyResult.externalAccountId,
    externalAccountName: verifyResult.externalAccountName,
    status,
    scopesJson: verifyResult.scopes,
    metadataJson: verifyResult.metadata,
    tokenExpiresAt: verifyResult.tokenExpiresAt,
    lastVerifiedAt: now,
    createdByUserId: options.actorUserId,
  });

  await db.insert(encryptedCredentials).values({
    workspaceId: options.workspaceId,
    connectionId,
    keyVersion: envelope.keyVersion,
    saltB64: envelope.saltB64,
    ivB64: envelope.ivB64,
    authTagB64: envelope.authTagB64,
    ciphertextB64: envelope.ciphertextB64,
    maskedPreview,
  });

  await recordAuditEvent({
    workspaceId: options.workspaceId,
    actorUserId: options.actorUserId,
    action: "provider.connected",
    resourceType: "provider_connection",
    resourceId: connectionId,
    outcome: "success",
    ipAddress: options.ipAddress,
    userAgent: options.userAgent,
    metadata: {
      provider: options.input.provider,
      label: options.input.label,
      environment: payload.environment,
    },
  });

  const list = await listWorkspaceConnections(options.workspaceId);
  const created = list.find((c) => c.id === connectionId);
  if (!created) throw new Error("Failed to read created connection.");
  return created;
}

export async function verifyStoredProviderConnection(options: {
  workspaceId: string;
  connectionId: string;
  actorUserId: string;
  ipAddress: string | null;
  userAgent: string | null;
}): Promise<SanitizedProviderConnection> {
  const { connection, credentials } = await loadDecryptedProviderConnection(
    options.workspaceId,
    options.connectionId,
  );

  const verify = await verifyProviderCredentials(credentials);
  const db = await getDb();
  const now = new Date();
  const nextStatus: ConnectionStatus = verify.valid
    ? computeStatusFromVerification(verify.tokenExpiresAt)
    : verify.errorCode === "AUTH_FAILED" || verify.errorCode === "TOKEN_INACTIVE"
      ? "needs_reauth"
      : "error";

  await db
    .update(providerConnections)
    .set({
      status: nextStatus,
      externalAccountId: verify.externalAccountId ?? connection.externalAccountId,
      externalAccountName:
        verify.externalAccountName ?? connection.externalAccountName,
      scopesJson: verify.valid ? verify.scopes : connection.scopesJson,
      metadataJson: verify.valid
        ? { ...connection.metadataJson, ...verify.metadata }
        : connection.metadataJson,
      tokenExpiresAt: verify.tokenExpiresAt,
      lastVerifiedAt: now,
      lastErrorCode: verify.valid ? null : verify.errorCode ?? "VERIFY_FAILED",
      lastErrorMessage: verify.valid ? null : verify.errorMessage ?? null,
      updatedAt: now,
    })
    .where(
      and(
        eq(providerConnections.id, connection.id),
        eq(providerConnections.workspaceId, options.workspaceId),
      ),
    );

  await recordAuditEvent({
    workspaceId: options.workspaceId,
    actorUserId: options.actorUserId,
    action: "provider.verified",
    resourceType: "provider_connection",
    resourceId: connection.id,
    outcome: verify.valid ? "success" : "failure",
    ipAddress: options.ipAddress,
    userAgent: options.userAgent,
    metadata: { provider: connection.provider, status: nextStatus },
  });

  const list = await listWorkspaceConnections(options.workspaceId);
  const updated = list.find((c) => c.id === connection.id);
  if (!updated) throw new Error("Connection disappeared after update.");
  return updated;
}

export async function reconnectStoredProviderConnection(options: {
  workspaceId: string;
  connectionId: string;
  actorUserId: string;
  ipAddress: string | null;
  userAgent: string | null;
  input: ConnectProviderInput;
}): Promise<SanitizedProviderConnection> {
  const db = await getDb();
  const [existing] = await db
    .select()
    .from(providerConnections)
    .where(
      and(
        eq(providerConnections.id, options.connectionId),
        eq(providerConnections.workspaceId, options.workspaceId),
      ),
    )
    .limit(1);

  if (!existing) {
    throw new Error("Provider connection not found.");
  }
  if (existing.provider !== options.input.provider) {
    throw new Error("Provider type mismatch during reconnection.");
  }

  const { payload, previewSource } = buildCredentialPayload(options.input);
  const verify = await verifyProviderCredentials(payload);
  if (!verify.valid) {
    throw new Error(verify.errorMessage ?? "Reconnection verification failed.");
  }

  const keyVersion = getCurrentKeyVersion();
  const envelope = encryptCredentialPayload(
    payload as unknown as Record<string, unknown>,
    {
      workspaceId: options.workspaceId,
      connectionId: existing.id,
      provider: existing.provider,
    },
    keyVersion,
  );
  const now = new Date();
  const status = computeStatusFromVerification(verify.tokenExpiresAt);

  await db
    .update(encryptedCredentials)
    .set({
      keyVersion: envelope.keyVersion,
      saltB64: envelope.saltB64,
      ivB64: envelope.ivB64,
      authTagB64: envelope.authTagB64,
      ciphertextB64: envelope.ciphertextB64,
      maskedPreview: maskSecretPreview(previewSource),
      rotatedAt: now,
    })
    .where(
      and(
        eq(encryptedCredentials.connectionId, existing.id),
        eq(encryptedCredentials.workspaceId, options.workspaceId),
      ),
    );

  await db
    .update(providerConnections)
    .set({
      label: options.input.label,
      environment: payload.environment,
      authMethod: payload.authMethod,
      externalAccountId: verify.externalAccountId,
      externalAccountName: verify.externalAccountName,
      status,
      scopesJson: verify.scopes,
      metadataJson: verify.metadata,
      tokenExpiresAt: verify.tokenExpiresAt,
      lastVerifiedAt: now,
      lastErrorCode: null,
      lastErrorMessage: null,
      updatedAt: now,
    })
    .where(
      and(
        eq(providerConnections.id, existing.id),
        eq(providerConnections.workspaceId, options.workspaceId),
      ),
    );

  await recordAuditEvent({
    workspaceId: options.workspaceId,
    actorUserId: options.actorUserId,
    action: "provider.reconnected",
    resourceType: "provider_connection",
    resourceId: existing.id,
    outcome: "success",
    ipAddress: options.ipAddress,
    userAgent: options.userAgent,
    metadata: { provider: existing.provider },
  });

  const list = await listWorkspaceConnections(options.workspaceId);
  return list.find((c) => c.id === existing.id)!;
}

export async function disconnectWorkspaceProvider(options: {
  workspaceId: string;
  connectionId: string;
  actorUserId: string;
  ipAddress: string | null;
  userAgent: string | null;
}): Promise<void> {
  const db = await getDb();
  const [existing] = await db
    .select()
    .from(providerConnections)
    .where(
      and(
        eq(providerConnections.id, options.connectionId),
        eq(providerConnections.workspaceId, options.workspaceId),
      ),
    )
    .limit(1);

  if (!existing) {
    throw new Error("Provider connection not found.");
  }

  await db
    .delete(providerConnections)
    .where(
      and(
        eq(providerConnections.id, existing.id),
        eq(providerConnections.workspaceId, options.workspaceId),
      ),
    );

  await recordAuditEvent({
    workspaceId: options.workspaceId,
    actorUserId: options.actorUserId,
    action: "provider.disconnected",
    resourceType: "provider_connection",
    resourceId: existing.id,
    outcome: "success",
    ipAddress: options.ipAddress,
    userAgent: options.userAgent,
    metadata: { provider: existing.provider, label: existing.label },
  });
}
