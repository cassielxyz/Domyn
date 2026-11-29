import { expect, test } from "@playwright/test";
import { connectAllProvidersViaWizard } from "./helpers/onboard";

const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "laptop", width: 1024, height: 768 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "mobile", width: 375, height: 812 },
];

const DASHBOARD_ROUTES = [
  "/domains",
  "/subdomains",
  "/providers",
  "/automation",
  "/audit",
  "/settings",
];

test.describe("Phase 8 — Production Hardening, Accessibility & Viewport Sweep", () => {
  test("verifies security headers, unauthenticated API denial, reduced-motion accessibility, and zero viewport overflow across all routes", async ({
    page,
    request,
  }) => {
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    // 1. Protected API endpoints must still reject unauthenticated calls with 401
    for (const apiPath of [
      "/api/domains",
      "/api/providers",
      "/api/subdomains",
      "/api/jobs",
      "/api/audit",
      "/api/workspaces",
      "/api/providers/oauth/vercel/start",
    ]) {
      const apiRes = await request.get(apiPath);
      expect(apiRes.status(), `Unauthenticated API denial for ${apiPath}`).toBe(
        401,
      );
    }
    for (const postPath of [
      "/api/providers/connect",
      "/api/onboarding/complete",
    ]) {
      const postRes = await request.post(postPath, { data: {} });
      expect(postRes.status(), `Unauthenticated API denial for POST ${postPath}`).toBe(
        401,
      );
    }

    // 2. Verify security headers & full-screen onboarding on "/"
    const landingRes = await page.goto("/");
    expect(landingRes).not.toBeNull();
    const headers = landingRes!.headers();
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["content-security-policy"]).toContain("default-src 'self'");

    // 3. Complete mandatory 5-step onboarding & verify keyboard skip-link focus
    await connectAllProvidersViaWizard(page);

    await page.goto("/domains");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.keyboard.press("Tab");
    const skipLink = page.getByRole("link", { name: /Skip to.*content/i });
    await expect(skipLink).toBeFocused();

    // 4. Sweep all 6 authenticated routes across all 4 viewports (desktop, laptop, tablet, mobile)
    for (const route of DASHBOARD_ROUTES) {
      for (const vp of VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.goto(route);
        await page.waitForTimeout(80);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth > window.innerWidth,
        );
        expect(
          overflow,
          `Horizontal overflow on ${route} at ${vp.name} (${vp.width}px)`,
        ).toBe(false);
        await expect(page.locator("h1").first()).toBeVisible();
      }
    }

    expect(consoleErrors).toEqual([]);
  });
});
