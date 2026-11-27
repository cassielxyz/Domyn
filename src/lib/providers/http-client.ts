import { assertAllowedProviderUrl } from "@/lib/security/validators";
import { redactString } from "@/lib/security/redact";

export class ProviderApiError extends Error {
  readonly provider: string;
  readonly statusCode: number;
  readonly code: string;
  readonly retryable: boolean;

  constructor(options: {
    provider: string;
    statusCode: number;
    code: string;
    message: string;
    retryable?: boolean;
  }) {
    super(redactString(options.message));
    this.provider = options.provider;
    this.statusCode = options.statusCode;
    this.code = options.code;
    this.retryable = Boolean(options.retryable);
  }
}

export interface ProviderHttpOptions {
  provider: string;
  url: string;
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxRetries?: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(headerVal: string | null, attempt: number): number {
  if (headerVal) {
    const seconds = Number(headerVal);
    if (!Number.isNaN(seconds) && seconds > 0) {
      return Math.min(seconds * 1000, 15_000);
    }
  }
  const base = Math.min(1000 * 2 ** attempt, 8000);
  const jitter = Math.floor(Math.random() * 250);
  return base + jitter;
}

/**
 * ASVS 13.2.4 / 13.2.6: Enforces hardcoded official provider origins, 15s timeouts,
 * safe 429/5xx backoff on idempotent reads, and secret redaction in error messages.
 */
export async function providerFetch(
  options: ProviderHttpOptions,
): Promise<{ status: number; text: string; headers: Headers }> {
  const safeUrl = assertAllowedProviderUrl(options.url);
  const method = options.method ?? "GET";
  const timeoutMs = options.timeoutMs ?? 15_000;
  const maxRetries =
    options.maxRetries ?? (method === "GET" ? 2 : 1);

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    let response: Response;
    try {
      response = await fetch(safeUrl.toString(), {
        method,
        headers: options.headers,
        body: options.body,
        signal: AbortSignal.timeout(timeoutMs),
        redirect: "error", // Never follow redirects off allowlisted origins
      });
    } catch (error) {
      if (attempt < maxRetries) {
        await sleep(parseRetryAfterMs(null, attempt));
        continue;
      }
      const msg = error instanceof Error ? error.message : "Network timeout";
      throw new ProviderApiError({
        provider: options.provider,
        statusCode: 504,
        code: "NETWORK_ERROR",
        message: `${options.provider} API request failed: ${msg}`,
        retryable: true,
      });
    }

    const text = await response.text();
    if (response.status === 429 || (response.status >= 500 && method === "GET")) {
      if (attempt < maxRetries) {
        await sleep(parseRetryAfterMs(response.headers.get("retry-after"), attempt));
        continue;
      }
    }

    if (!response.ok) {
      const isAuthFailure = response.status === 401 || response.status === 403;
      throw new ProviderApiError({
        provider: options.provider,
        statusCode: response.status,
        code:
          response.status === 429
            ? "RATE_LIMITED"
            : isAuthFailure
              ? "AUTH_FAILED"
              : `HTTP_${response.status}`,
        message: `${options.provider} returned HTTP ${response.status}`,
        retryable: response.status === 429 || response.status >= 500,
      });
    }

    return { status: response.status, text, headers: response.headers };
  }

  throw new ProviderApiError({
    provider: options.provider,
    statusCode: 500,
    code: "EXHAUSTED_RETRIES",
    message: `${options.provider} API failed after retries.`,
    retryable: true,
  });
}
