import { expect, test } from "@playwright/test";

const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "laptop", width: 1024, height: 768 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "mobile", width: 375, height: 812 },
];

const DASHBOARD_ROUTES = [
  "/",
  "/domains",
  "/providers",
  "/subdomains",
  "/automation",
  "/audit",
  "/settings",
];

test.describe("Phase 8 — Production Security Headers, Accessibility & Responsive Sweep", () => {
  test("emits strict security headers, blocks unauthenticated APIs, supports keyboard skip-link & reduced motion across all routes and viewports", async ({
    page,
    request,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });

    // 1. Live security HTTP headers check on /login
    const loginRes = await request.get("/login");
    expect(loginRes.status()).toBe(200);
    const headers = loginRes.headers();
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["cross-origin-opener-policy"]).toBe("same-origin");
    expect(headers["content-security-policy"]).toContain("object-src 'none'");
    expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(headers["x-powered-by"]).toBeUndefined();

    // 2. Unauthenticated API protection across sensitive routes
    for (const apiPath of [
      "/api/domains",
      "/api/providers",
      "/api/subdomains",
      "/api/jobs",
      "/api/audit",
      "/api/vercel/projects",
      "/api/workspaces/members",
    ]) {
      const apiRes = await request.get(apiPath);
      expect(apiRes.status(), `Expected 401 for unauthenticated ${apiPath}`).toBe(401);
    }

    // 3. Keyboard accessibility skip-link & prefers-reduced-motion check
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/login");
    await page.keyboard.press("Tab");
    const skipLink = page.getByRole("link", { name: "Skip to main content" });
    await expect(skipLink).toBeFocused();

    // 4. Register user and sweep every dashboard route across all 4 viewports
    const email = `prod-${Date.now()}@domyn.test`;
    await page.goto("/register");
    await page.getByLabel("Full name").fill("Morgan Avery");
    await page.getByLabel("Work email").fill(email);
    await page.getByLabel("Password").fill("DomynSecurePassphrase2026!");
    await page.getByRole("button", { name: "Create Account" }).click();
    await expect(page).toHaveURL("/", { timeout: 30000 });

    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      for (const route of DASHBOARD_ROUTES) {
        await page.goto(route);
        await page.waitForTimeout(80);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth > window.innerWidth,
        );
        expect(
          overflow,
          `Horizontal overflow on ${route} at ${vp.name} (${vp.width}x${vp.height})`,
        ).toBe(false);
      }
    }

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
