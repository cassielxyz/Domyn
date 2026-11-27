import crypto from "node:crypto";

// ASVS 11.3.2 / 11.3.4 / 11.4 / 13.3: Authenticated AES-256-GCM envelope encryption
// with per-record HKDF-SHA256 derived keys and AAD tenant/connection binding.

export interface EncryptedEnvelope {
  keyVersion: number;
  saltB64: string;
  ivB64: string;
  authTagB64: string;
  ciphertextB64: string;
}

export interface CredentialAadContext {
  workspaceId: string;
  connectionId: string;
  provider: string;
}

function getMasterKeyForVersion(version: number): Buffer {
  const raw =
    version === 1
      ? process.env.DOMYN_MASTER_KEY
      : process.env[`DOMYN_MASTER_KEY_V${version}`];

  if (!raw) {
    throw new Error(`Missing DOMYN_MASTER_KEY for key version ${version}.`);
  }

  const decoded = Buffer.from(raw, "base64");
  if (decoded.length === 32) {
    return decoded;
  }

  // Allow 64-char hex or >=32-byte UTF-8 passphrase derived deterministically if supplied in dev
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, "hex");
  }

  if (Buffer.byteLength(raw, "utf8") >= 32) {
    return crypto.createHash("sha256").update(raw, "utf8").digest();
  }

  throw new Error(`DOMYN_MASTER_KEY v${version} must provide at least 256 bits of entropy.`);
}

export function getCurrentKeyVersion(): number {
  const parsed = Number(process.env.DOMYN_CURRENT_KEY_VERSION ?? "1");
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : 1;
}

function deriveRecordKey(
  masterKey: Buffer,
  salt: Buffer,
  context: CredentialAadContext,
  keyVersion: number,
): Buffer {
  const info = Buffer.from(
    `domyn:cred:v${keyVersion}:${context.workspaceId}:${context.provider}`,
    "utf8",
  );
  return Buffer.from(crypto.hkdfSync("sha256", masterKey, salt, info, 32));
}

function buildAad(context: CredentialAadContext): Buffer {
  return Buffer.from(
    `${context.workspaceId}:${context.connectionId}:${context.provider}`,
    "utf8",
  );
}

export function encryptCredentialPayload<T extends Record<string, unknown>>(
  payload: T,
  context: CredentialAadContext,
  keyVersion = getCurrentKeyVersion(),
): EncryptedEnvelope {
  const masterKey = getMasterKeyForVersion(keyVersion);
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12); // 96-bit unique GCM nonce (ASVS 11.3.4)
  const recordKey = deriveRecordKey(masterKey, salt, context, keyVersion);

  const cipher = crypto.createCipheriv("aes-256-gcm", recordKey, iv);
  cipher.setAAD(buildAad(context));

  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();

  // Zero sensitive ephemeral buffers
  recordKey.fill(0);
  plaintext.fill(0);

  return {
    keyVersion,
    saltB64: salt.toString("base64"),
    ivB64: iv.toString("base64"),
    authTagB64: authTag.toString("base64"),
    ciphertextB64: encrypted.toString("base64"),
  };
}

export function decryptCredentialPayload<T extends Record<string, unknown>>(
  envelope: EncryptedEnvelope,
  context: CredentialAadContext,
): T {
  const masterKey = getMasterKeyForVersion(envelope.keyVersion);
  const salt = Buffer.from(envelope.saltB64, "base64");
  const iv = Buffer.from(envelope.ivB64, "base64");
  const authTag = Buffer.from(envelope.authTagB64, "base64");
  const ciphertext = Buffer.from(envelope.ciphertextB64, "base64");

  if (iv.length !== 12 || authTag.length !== 16) {
    throw new Error("Malformed encrypted credential envelope.");
  }

  const recordKey = deriveRecordKey(masterKey, salt, context, envelope.keyVersion);
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", recordKey, iv);
    decipher.setAAD(buildAad(context));
    decipher.setAuthTag(authTag);

    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const json = decrypted.toString("utf8");
    decrypted.fill(0);
    return JSON.parse(json) as T;
  } finally {
    recordKey.fill(0);
  }
}
