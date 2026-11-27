import { expect, test } from "@playwright/test";

const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "laptop", width: 1024, height: 768 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "mobile", width: 375, height: 812 },
];

test.describe("Phase 1 — Foundation, Auth & Responsive Dashboard", () => {
  test("redirects unauthenticated user to /login, supports registration, login/logout, workspace switching, and responsive viewports", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });

    // 1. Unauthenticated access redirects to /login
    await page.goto("/");
    await expect(page).toHaveURL(/\/login/, { timeout: 20000 });
    await page.waitForLoadState("networkidle");

    // 2. Register a new account
    const uniqueEmail = `founder-${Date.now()}@domyn.test`;
    await page.getByRole("link", { name: "Create an account" }).click();
    await expect(page).toHaveURL(/\/register/, { timeout: 20000 });

    await page.getByLabel("Full name").fill("Alex Mercer");
    await page.getByLabel("Work email").fill(uniqueEmail);
    await page.getByLabel("Password").fill("DomynSecurePassphrase2026!");

    const signupResponsePromise = page.waitForResponse(
      (res) => res.url().includes("/api/auth/sign-up/email"),
      { timeout: 30000 },
    );
    await page.getByRole("button", { name: "Create Account" }).click();
    const signupResponse = await signupResponsePromise;
    expect(signupResponse.status(), "Signup API should succeed").toBeLessThan(400);

    await expect(page).toHaveURL("/", { timeout: 30000 });
    await expect(
      page.getByRole("heading", { name: "Infrastructure Overview" }),
    ).toBeVisible({ timeout: 15000 });

    // 3. Verify core overview elements and quick actions
    await expect(page.getByText("Total Domains")).toBeVisible();
    await expect(page.getByText("Connected Providers")).toBeVisible();
    await expect(page.getByText("Cloudflare Protected")).toBeVisible();
    await expect(page.getByText("Vercel Connected")).toBeVisible();
    await expect(page.getByText("Pending Configurations")).toBeVisible();
    await expect(page.getByText("Expiring Soon (30d)")).toBeVisible();
    await expect(page.getByText("Recent Activities")).toBeVisible();

    await expect(
      page.getByRole("link", { name: "Connect Provider", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Create Subdomain", exact: true }),
    ).toBeVisible();

    // Create a second workspace via WorkspaceSwitcher
    await page.getByRole("button", { name: /Active workspace:/ }).click();
    await page.getByRole("menuitem", { name: "New Workspace" }).click();
    await page.getByLabel("Workspace name").fill("Production Domains");
    await page.getByRole("button", { name: "Create Workspace" }).click();
    await expect(
      page.getByRole("button", { name: "Active workspace: Production Domains" }),
    ).toBeVisible({ timeout: 10000 });

    // 4. Verify responsive layout across all 4 required viewports (no horizontal overflow)
    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.waitForTimeout(100);
      const overflow = await page.evaluate(() => {
        return document.documentElement.scrollWidth > window.innerWidth;
      });
      expect(overflow, `Horizontal overflow detected on ${vp.name}`).toBe(false);
    }

    // 5. Verify mobile bottom navigation exists at 375px
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(
      page.getByRole("navigation", { name: "Mobile quick navigation" }),
    ).toBeVisible();

    // 6. Sign out and sign back in on Desktop
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: "Sign Out" }).click();
    await expect(page).toHaveURL(/\/login/, { timeout: 15000 });

    await page.getByLabel("Work email").fill(uniqueEmail);
    await page.getByLabel("Password").fill("DomynSecurePassphrase2026!");
    await page.getByRole("button", { name: "Sign In" }).click();
    await expect(page).toHaveURL("/", { timeout: 20000 });
    await expect(
      page.getByRole("heading", { name: "Infrastructure Overview" }),
    ).toBeVisible({ timeout: 15000 });

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
