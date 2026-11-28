import { expect, test } from "@playwright/test";

const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "laptop", width: 1024, height: 768 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "mobile", width: 375, height: 812 },
];

test.describe("Phase 1 — Direct Onboarding Wizard, Workspace & Responsive Dashboard", () => {
  test("redirects /login and /register to /, runs step-by-step provider onboarding, workspace switching, and responsive viewports", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });

    // 1. /login and /register redirect directly to / without password wall
    await page.goto("/login");
    await expect(page).toHaveURL("/", { timeout: 15000 });

    await expect(
      page.getByRole("heading", { name: "Connect Your Provider Accounts" }),
    ).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Step 1 of 5")).toBeVisible();

    // 2. Step-by-step onboarding: Connect GoDaddy, skip Namecheap & Name.com, connect Cloudflare & Vercel
    await page.getByLabel("Personal Access Token").fill("gd_pat_onboard_1111");
    await page.getByRole("button", { name: /Verify & Connect GoDaddy/ }).click();

    await expect(page.getByText("Step 2 of 5")).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Skip Namecheap" }).click();

    await expect(page.getByText("Step 3 of 5")).toBeVisible();
    await page.getByRole("button", { name: "Skip Name.com" }).click();

    await expect(page.getByText("Step 4 of 5")).toBeVisible();
    await page.getByLabel("Scoped API Token").fill("cf_pat_onboard_2222");
    await page
      .getByRole("button", { name: /Verify & Connect Cloudflare/ })
      .click();

    await expect(page.getByText("Step 5 of 5")).toBeVisible({ timeout: 15000 });
    await page.getByLabel("Access Token").fill("vc_pat_onboard_3333");
    await page
      .getByRole("button", { name: /Connect Vercel & Sync Domains/ })
      .click();

    // Automatically navigates to /domains after sync
    await expect(page).toHaveURL("/domains", { timeout: 20000 });
    await expect(page.getByText("acmecloud.io").first()).toBeVisible({
      timeout: 15000,
    });

    // 3. Visit Overview Dashboard and verify metrics + quick actions
    await page.getByRole("link", { name: "Overview" }).first().click();
    await expect(page).toHaveURL("/");
    await expect(
      page.getByRole("heading", { name: "Infrastructure Overview" }),
    ).toBeVisible({ timeout: 15000 });

    await expect(page.getByText("Total Domains")).toBeVisible();
    await expect(page.getByText("Connected Providers")).toBeVisible();
    await expect(page.getByText("Cloudflare Protected")).toBeVisible();
    await expect(page.getByText("Vercel Connected")).toBeVisible();
    await expect(page.getByText("Pending Configurations")).toBeVisible();
    await expect(page.getByText("Expiring Soon (30d)")).toBeVisible();
    await expect(page.getByText("Recent Activities")).toBeVisible();

    // 4. Create a second workspace via WorkspaceSwitcher
    await page.getByRole("button", { name: /Active workspace:/ }).click();
    await page.getByRole("menuitem", { name: "New Workspace" }).click();
    await page.getByLabel("Workspace name").fill("Production Domains");
    await page.getByRole("button", { name: "Create Workspace" }).click();
    await expect(
      page.getByRole("button", { name: "Active workspace: Production Domains" }),
    ).toBeVisible({ timeout: 10000 });

    // 5. Verify responsive layout across all 4 required viewports
    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.waitForTimeout(100);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(overflow, `Horizontal overflow detected on ${vp.name}`).toBe(false);
    }

    // 6. Verify mobile bottom navigation exists at 375px
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(
      page.getByRole("navigation", { name: "Mobile quick navigation" }),
    ).toBeVisible();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
