import { describe, expect, it } from "vitest";
import {
  getRegistrarNameserverDeepLink,
  normalizeRegistrarSlug,
} from "@/lib/providers/registrar-links";

describe("Registrar deep-links & normalization", () => {
  it("normalizes registrar strings cleanly from RDAP or user selection", () => {
    expect(normalizeRegistrarSlug("Namecheap, Inc.")).toEqual({
      slug: "namecheap",
      displayName: "Namecheap",
    });
    expect(normalizeRegistrarSlug("GoDaddy.com, LLC")).toEqual({
      slug: "godaddy",
      displayName: "GoDaddy",
    });
    expect(normalizeRegistrarSlug("external_unconnected")).toBeNull();
  });

  it("builds direct domain nameserver portal deep-links for Namecheap, GoDaddy, and Name.com", () => {
    const nc = getRegistrarNameserverDeepLink("namecheap", "cassiel.shop");
    expect(nc?.url).toBe(
      "https://ap.www.namecheap.com/domains/domaincontrolpanel/cassiel.shop/domain",
    );
    expect(nc?.buttonLabel).toContain("Namecheap");

    const gd = getRegistrarNameserverDeepLink("godaddy", "cassiel.shop");
    expect(gd?.url).toBe(
      "https://dcc.godaddy.com/control/portfolio/cassiel.shop/settings?tab=dns",
    );

    const nm = getRegistrarNameserverDeepLink("namecom", "cassiel.shop");
    expect(nm?.url).toBe(
      "https://www.name.com/account/domain/details/cassiel.shop#nameservers",
    );
  });
});
