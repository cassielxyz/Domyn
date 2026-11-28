import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { encryptedCredentials, providerConnections } from "@/db/schema";
import {
  decryptCredentialPayload,
  encryptCredentialPayload,
} from "@/lib/crypto/vault";
import { maskSecretPreview } from "@/lib/security/redact";
import type { ProviderCredentialPayload } from "@/lib/providers/types";

export const VAULT_BACKUP_COOKIE_NAME = "domyn_vault";

type VaultCookieSnapshot = {
  w: string;
  items: Array<{
    id: string;
    label: string;
    creds: ProviderCredentialPayload;
    extId?: string | null;
    extName?: string | null;
    scopes?: string[];
  }>;
};

function getVaultAad(workspaceId: string) {
  return {
    workspaceId,
    connectionId: "vault_cookie_v1",
    provider: "bundle",
  };
}

function extractSecretForMask(creds: ProviderCredentialPayload): string {
  switch (creds.provider) {
    case "godaddy":
      return creds.accessToken ?? creds.apiKey ?? "";
    case "namecheap":
      return creds.apiKey;
    case "namecom":
      return creds.apiToken;
    case "cloudflare":
      return creds.apiToken;
    case "vercel":
      return creds.accessToken;
  }
}

export async function sealWorkspaceVaultCookie(
  workspaceId: string,
): Promise<string | null> {
  const db = await getDb();
  const rows = await db
    .select({
      conn: providerConnections,
      cred: encryptedCredentials,
    })
    .from(providerConnections)
    .innerJoin(
      encryptedCredentials,
      eq(encryptedCredentials.connectionId, providerConnections.id),
    )
    .where(eq(providerConnections.workspaceId, workspaceId));

  const activeRows = rows.filter((r) => r.conn.status !== "disconnected");
  if (activeRows.length === 0) return "";

  const items: VaultCookieSnapshot["items"] = [];
  for (const r of activeRows) {
    try {
      const creds = decryptCredentialPayload<ProviderCredentialPayload>(
        {
          keyVersion: r.cred.keyVersion,
          saltB64: r.cred.saltB64,
          ivB64: r.cred.ivB64,
          authTagB64: r.cred.authTagB64,
          ciphertextB64: r.cred.ciphertextB64,
        },
        {
          workspaceId,
          connectionId: r.conn.id,
          provider: r.conn.provider,
        },
      );
      items.push({
        id: r.conn.id,
        label: r.conn.label,
        creds,
        extId: r.conn.externalAccountId,
        extName: r.conn.externalAccountName,
        scopes: r.conn.scopesJson,
      });
    } catch {
      // Skip unreadable entry cleanly
    }
  }

  const envelope = encryptCredentialPayload(
    { w: workspaceId, items } satisfies VaultCookieSnapshot,
    getVaultAad(workspaceId),
  );
  const compact = Buffer.from(JSON.stringify(envelope), "utf8").toString(
    "base64url",
  );
  // Respect browser 4KB cookie limit cleanly
  if (compact.length > 3800) {
    return null;
  }
  return compact;
}

export async function attachSealedVaultCookie(
  response: NextResponse,
  workspaceId: string,
  isHttps: boolean,
): Promise<void> {
  const sealed = await sealWorkspaceVaultCookie(workspaceId).catch(() => null);
  if (sealed === null) return;
  if (sealed === "") {
    response.cookies.set(VAULT_BACKUP_COOKIE_NAME, "", {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: isHttps,
      maxAge: 0,
    });
    return;
  }
  response.cookies.set(VAULT_BACKUP_COOKIE_NAME, sealed, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: isHttps,
    maxAge: 60 * 60 * 24 * 30,
  });
}

export async function hydrateWorkspaceFromVaultCookie(
  workspaceId: string,
  actorUserId: string,
  rawCookie: string | undefined | null,
): Promise<void> {
  if (!rawCookie) return;
  const db = await getDb();

  const existing = await db
    .select({ id: providerConnections.id })
    .from(providerConnections)
    .where(eq(providerConnections.workspaceId, workspaceId));

  if (existing.length > 0) return;

  let snapshot: VaultCookieSnapshot;
  try {
    const envelope = JSON.parse(
      Buffer.from(rawCookie, "base64url").toString("utf8"),
    );
    snapshot = decryptCredentialPayload<VaultCookieSnapshot>(
      envelope,
      getVaultAad(workspaceId),
    );
  } catch {
    return;
  }

  if (snapshot.w !== workspaceId || !Array.isArray(snapshot.items)) return;

  for (const item of snapshot.items) {
    const [already] = await db
      .select({ id: providerConnections.id })
      .from(providerConnections)
      .where(
        and(
          eq(providerConnections.id, item.id),
          eq(providerConnections.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    if (already) continue;

    const envVal =
      "environment" in item.creds ? item.creds.environment : "production";
    const authMethod =
      item.creds.provider === "godaddy" || item.creds.provider === "vercel"
        ? item.creds.authMethod
        : item.creds.provider === "namecheap"
          ? "api_key"
          : item.creds.provider === "namecom"
            ? "basic"
            : "pat";

    await db
      .insert(providerConnections)
      .values({
        id: item.id,
        workspaceId,
        provider: item.creds.provider,
        label: item.label,
        environment: envVal,
        authMethod,
        externalAccountId: item.extId ?? null,
        externalAccountName: item.extName ?? null,
        status: "connected",
        scopesJson: item.scopes ?? [],
        metadataJson: {},
        createdByUserId: actorUserId,
      })
      .onConflictDoNothing();

    const encrypted = encryptCredentialPayload(item.creds, {
      workspaceId,
      connectionId: item.id,
      provider: item.creds.provider,
    });

    await db
      .insert(encryptedCredentials)
      .values({
        workspaceId,
        connectionId: item.id,
        keyVersion: encrypted.keyVersion,
        saltB64: encrypted.saltB64,
        ivB64: encrypted.ivB64,
        authTagB64: encrypted.authTagB64,
        ciphertextB64: encrypted.ciphertextB64,
        maskedPreview: maskSecretPreview(extractSecretForMask(item.creds)),
      })
      .onConflictDoNothing();
  }
}
