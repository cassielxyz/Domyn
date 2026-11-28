export interface WorkspaceSessionTokenPayload {
  u: string; // userId
  w: string; // workspaceId
  t: number; // issuedAt epoch seconds
}

export const WORKSPACE_COOKIE_NAME = "domyn_ws";
export const WORKSPACE_INTERNAL_HEADER = "x-domyn-ws-token";

function getSigningSecret(): string {
  return (
    process.env.BETTER_AUTH_SECRET ||
    process.env.DOMYN_MASTER_KEY ||
    "domyn-local-workspace-cookie-signing-key"
  );
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(input: string): Uint8Array | null {
  try {
    const padded = input.replace(/-/g, "+").replace(/_/g, "/") +
      "===".slice((input.length + 3) % 4);
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

async function importHmacKey(): Promise<CryptoKey> {
  const enc = new TextEncoder().encode(getSigningSecret());
  return crypto.subtle.importKey(
    "raw",
    enc,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

export async function signWorkspaceToken(
  payload: WorkspaceSessionTokenPayload,
): Promise<string> {
  const payloadBytes = new TextEncoder().encode(JSON.stringify(payload));
  const payloadB64 = toBase64Url(payloadBytes);
  const key = await importHmacKey();
  const sigBuf = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(payloadB64),
  );
  const sigB64 = toBase64Url(new Uint8Array(sigBuf));
  return `${payloadB64}.${sigB64}`;
}

export async function verifyWorkspaceToken(
  token: string | undefined | null,
): Promise<WorkspaceSessionTokenPayload | null> {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const sigBytes = fromBase64Url(sigB64);
  if (!sigBytes) return null;

  const key = await importHmacKey();
  const valid = await crypto.subtle.verify(
    "HMAC",
    key,
    new Uint8Array(sigBytes),
    new TextEncoder().encode(payloadB64),
  );
  if (!valid) return null;

  const payloadBytes = fromBase64Url(payloadB64);
  if (!payloadBytes) return null;

  try {
    const parsed = JSON.parse(
      new TextDecoder().decode(payloadBytes),
    ) as Partial<WorkspaceSessionTokenPayload>;
    if (
      typeof parsed.u !== "string" ||
      typeof parsed.w !== "string" ||
      typeof parsed.t !== "number" ||
      !parsed.u ||
      !parsed.w
    ) {
      return null;
    }
    return { u: parsed.u, w: parsed.w, t: parsed.t };
  } catch {
    return null;
  }
}

export function generateOpaqueId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "")}`;
}
