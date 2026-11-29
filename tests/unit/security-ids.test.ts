import { describe, expect, it } from "vitest";
import { deterministicUuid } from "@/lib/security/ids";
import { isSharedPlatformDomain } from "@/lib/sync/discovery";

describe("Deterministic serverless IDs & shared-platform filtering", () => {
  it("generates stable RFC-4122 UUIDs across serverless instances", () => {
    const a = deterministicUuid("domain", "ws_1", "cassiel.store");
    const b = deterministicUuid("domain", "ws_1", "CASSIEL.STORE");
    const c = deterministicUuid("domain", "ws_2", "cassiel.store");

    expect(a).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it("excludes shared hosting suffixes such as vercel.app and now.sh from owned domains", () => {
    expect(isSharedPlatformDomain("vercel.app")).toBe(true);
    expect(isSharedPlatformDomain("my-app.vercel.app")).toBe(true);
    expect(isSharedPlatformDomain("preview.now.sh")).toBe(true);
    expect(isSharedPlatformDomain("cassiel.store")).toBe(false);
    expect(isSharedPlatformDomain("4found.in")).toBe(false);
  });
});
