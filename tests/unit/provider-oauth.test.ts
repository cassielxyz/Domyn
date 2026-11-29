import { describe, expect, it } from "vitest";
import {
  OPTIONAL_PROVIDERS,
  PROVIDER_ORDER,
  REQUIRED_PROVIDERS,
} from "@/lib/providers/metadata";
import {
  generatePkcePair,
  sanitizeOAuthReturnPath,
  sealOAuthStateCookie,
  verifyOAuthStateCookie,
} from "@/lib/providers/oauth";

describe("Provider onboarding requirements & OAuth security", () => {
  it("keeps GoDaddy, Cloudflare, and Vercel required and Namecheap/Name.com optional", () => {
    expect(REQUIRED_PROVIDERS).toEqual(["godaddy", "cloudflare", "vercel"]);
    expect(OPTIONAL_PROVIDERS).toEqual(["namecheap", "namecom"]);
    expect(PROVIDER_ORDER).toEqual([
      "godaddy",
      "cloudflare",
      "vercel",
      "namecheap",
      "namecom",
    ]);
  });

  it("seals and verifies PKCE OAuth state cookies and rejects tampered or open-redirect values", () => {
    const { verifier, challenge } = generatePkcePair();
    expect(verifier.length).toBeGreaterThan(20);
    expect(challenge.length).toBeGreaterThan(20);
    expect(challenge).not.toBe(verifier);

    const token = sealOAuthStateCookie({
      state: "state_123",
      verifier,
      workspaceId: "ws_1",
      provider: "vercel",
      returnTo: "/",
      exp: Date.now() + 60_000,
    });

    const verified = verifyOAuthStateCookie(token);
    expect(verified?.workspaceId).toBe("ws_1");
    expect(verified?.provider).toBe("vercel");
    expect(verifyOAuthStateCookie(`${token}tampered`)).toBeNull();

    expect(sanitizeOAuthReturnPath("/providers")).toBe("/providers");
    expect(sanitizeOAuthReturnPath("https://evil.example")).toBe("/");
    expect(sanitizeOAuthReturnPath("//evil.example")).toBe("/");
  });
});
