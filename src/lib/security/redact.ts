// ASVS 16.2 / 16.5: Never persist or return secrets, tokens, or auth headers in logs or errors.

const SENSITIVE_KEY_RE =
  /^(?:token|password|passphrase|credential|credentials|authorization|cookie|set-cookie|sso-key|secret|.*(?:api[_-]?(?:key|secret|token)|(?:access|refresh|id|auth|bearer|oauth)[_-]?token|private[_-]?key|client[_-]?secret|master[_-]?key|ciphertext(?:b64)?|auth[_-]?tag(?:b64)?|salt(?:b64)?|iv(?:b64)?|totp[_-]?(?:uri|secret)|backup[_-]?codes))$/i;

const TOKEN_PATTERNS: Array<[RegExp, string]> = [
  [/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]"],
  [/Basic\s+[A-Za-z0-9+/=]+/gi, "Basic [REDACTED]"],
  [/sso-key\s+[A-Za-z0-9_:-]+/gi, "sso-key [REDACTED]"],
  [/([?&](?:ApiKey|api_key|token|secret|password)=)[^&\s]+/gi, "$1[REDACTED]"],
];

export function redactString(input: string): string {
  let out = input.replace(/[\r\n\t]+/g, " ");
  for (const [pattern, replacement] of TOKEN_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function redactSecrets<T>(value: T, depth = 0): T {
  if (depth > 8 || value === null || value === undefined) {
    return value;
  }
  if (typeof value === "string") {
    return redactString(value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSecrets(item, depth + 1)) as T;
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(key)) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = redactSecrets(val, depth + 1);
      }
    }
    return out as T;
  }
  return value;
}

export function maskSecretPreview(secret: string): string {
  const clean = secret.trim();
  if (clean.length <= 6) {
    return "••••";
  }
  const head = clean.slice(0, 3);
  const tail = clean.slice(-4);
  return `${head}••••${tail}`;
}
