import crypto from "node:crypto";

/**
 * Generates a deterministic RFC-4122 v4-compatible UUID from normalized components.
 * Ensures identical entity IDs across stateless serverless instances without DB state sharing.
 */
export function deterministicUuid(
  namespace: string,
  ...parts: string[]
): string {
  const digest = crypto
    .createHash("sha256")
    .update(`${namespace}:${parts.map((p) => p.trim().toLowerCase()).join(":")}`)
    .digest();

  digest[6] = (digest[6]! & 0x0f) | 0x40;
  digest[8] = (digest[8]! & 0x3f) | 0x80;

  const hex = digest.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}
