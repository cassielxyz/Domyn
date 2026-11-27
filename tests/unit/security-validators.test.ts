import { describe, expect, it } from "vitest";
import {
  assertAllowedProviderUrl,
  isCloudflareProxyEligible,
  normalizeDomainFqdn,
  validateDnsRecordInput,
  validateSubdomainLabel,
} from "@/lib/security/validators";
import { maskSecretPreview, redactSecrets } from "@/lib/security/redact";

describe("Domain, DNS, SSRF & Redaction Security Validators", () => {
  it("normalizes FQDNs and punycode cleanly while rejecting malformed hosts", () => {
    expect(normalizeDomainFqdn("  Example.COM. ")).toBe("example.com");
    expect(normalizeDomainFqdn("bücher.example")).toBe("xn--bcher-kva.example");
    expect(normalizeDomainFqdn("_vercel.example.com")).toBe("_vercel.example.com");

    expect(() => normalizeDomainFqdn("https://example.com")).toThrow();
    expect(() => normalizeDomainFqdn("example.com/path")).toThrow();
    expect(() => normalizeDomainFqdn("*.example.com")).toThrow();
    expect(() => normalizeDomainFqdn("localhost")).toThrow();
    expect(() => normalizeDomainFqdn("192.168.1.1")).toThrow();
  });

  it("validates subdomain labels strictly", () => {
    expect(validateSubdomainLabel("App")).toBe("app");
    expect(validateSubdomainLabel("api-v2")).toBe("api-v2");
    expect(() => validateSubdomainLabel("@")).toThrow();
    expect(() => validateSubdomainLabel("a.b")).toThrow();
    expect(() => validateSubdomainLabel("-bad")).toThrow();
  });

  it("enforces hardcoded official HTTPS provider origins against SSRF", () => {
    expect(assertAllowedProviderUrl("https://api.cloudflare.com/client/v4/zones").hostname).toBe(
      "api.cloudflare.com",
    );
    expect(() => assertAllowedProviderUrl("http://api.cloudflare.com/client/v4/zones")).toThrow();
    expect(() => assertAllowedProviderUrl("https://169.254.169.254/latest/meta-data")).toThrow();
    expect(() => assertAllowedProviderUrl("https://evil.example.com/zones")).toThrow();
    expect(() => assertAllowedProviderUrl("https://user:pass@api.vercel.com/v2/user")).toThrow();
  });

  it("blocks Cloudflare proxy on unsafe DNS records and private targets", () => {
    expect(isCloudflareProxyEligible({ type: "A", name: "example.com" })).toBe(true);
    expect(isCloudflareProxyEligible({ type: "MX", name: "example.com" })).toBe(false);
    expect(isCloudflareProxyEligible({ type: "TXT", name: "example.com" })).toBe(false);
    expect(isCloudflareProxyEligible({ type: "CNAME", name: "_vercel.example.com" })).toBe(false);
    expect(isCloudflareProxyEligible({ type: "A", name: "mail.example.com" })).toBe(false);

    expect(() =>
      validateDnsRecordInput({
        type: "MX",
        name: "@",
        content: "mx.mailhost.example",
        ttl: 3600,
        proxied: true,
      }),
    ).toThrow();

    expect(() =>
      validateDnsRecordInput({
        type: "A",
        name: "app.example.com",
        content: "169.254.169.254",
        ttl: 300,
      }),
    ).toThrow();
  });

  it("redacts tokens and sensitive fields from objects and strings", () => {
    const cleaned = redactSecrets({
      headers: { Authorization: "Bearer super_secret_tok_123" },
      apiKey: "nc_secret",
      nested: { message: "Failed at ?ApiKey=xyz&foo=bar using sso-key abc:def" },
    });

    expect(JSON.stringify(cleaned)).not.toContain("super_secret_tok_123");
    expect(JSON.stringify(cleaned)).not.toContain("nc_secret");
    expect(JSON.stringify(cleaned)).not.toContain("xyz");
    expect(JSON.stringify(cleaned)).not.toContain("abc:def");
    expect(maskSecretPreview("cf_live_abcdef1234")).toBe("cf_••••1234");
  });
});
