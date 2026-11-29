import { expect, test } from "@playwright/test";
import { connectAllProvidersViaWizard } from "./helpers/onboard";

test.describe("Phase 1 — Required/Optional Onboarding, Branding & Account Overview", () => {
  test("enforces GoDaddy/Cloudflare/Vercel, lets user skip optional Namecheap/Name.com, renders dymn branding, and adapts cleanly across desktop/tablet/mobile", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    // Legacy login & register routes redirect to the workspace entrypoint
    await page.goto("/login");
    await expect(page).toHaveURL("/");

    await page.goto("/register");
    await expect(page).toHaveURL("/");

    // Verify exact title is "dymn" and wordmark shows "dymn" without sidebar chrome
    await expect(page).toHaveTitle("dymn");
    await expect(page.getByText("Connect Your Platform Accounts")).toBeVisible();
    await expect(page.getByText("dymn").first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Domains" })).toHaveCount(0);

    // Connect required GoDaddy, Cloudflare, Vercel and skip optional Namecheap/Name.com
    await connectAllProvidersViaWizard(page, { includeOptional: false });

    // Root "/" redirects straight to "/domains" once onboarded
    await page.goto("/");
    await expect(page).toHaveURL("/domains");
    await expect(page).toHaveTitle("dymn");
    await expect(page.getByText("Primary Workspace").first()).toBeVisible();

    // Overview has moved into Account & Settings (/settings)
    await page.getByRole("link", { name: /Account & Settings/i }).first().click();
    await expect(page).toHaveURL("/settings");
    await expect(
      page.getByRole("heading", { name: "Account, Infrastructure Overview & Settings" }),
    ).toBeVisible();
    await expect(page.getByText("Total Domains").first()).toBeVisible();
    await expect(page.getByText("Connected Providers").first()).toBeVisible();
    await expect(page.getByText("Cloudflare Protected").first()).toBeVisible();
    await expect(page.getByText("Vercel Connected").first()).toBeVisible();
    await expect(page.getByText("Recent Activities").first()).toBeVisible();

    // Responsive check across Desktop (1440), Laptop (1024), Tablet (768), and Mobile (375)
    for (const vp of [
      { width: 1440, height: 900 },
      { width: 1024, height: 768 },
      { width: 768, height: 1024 },
      { width: 375, height: 812 },
    ]) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(100);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(overflow, `Horizontal overflow at ${vp.width}px`).toBe(false);
    }

    // Mobile bottom navigation & menu sheet at 375px
    await expect(page.getByRole("link", { name: "Domains" }).last()).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Open navigation menu" }),
    ).toBeVisible();

    // Switch back to desktop & test Workspace Switcher creates a new workspace cleanly
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("button", { name: /Active workspace:/i }).click();
    await page.getByRole("menuitem", { name: /New Workspace/i }).click();
    await page.getByLabel("Workspace name").fill("Production Domains");
    await page.getByRole("button", { name: "Create Workspace" }).click();

    // A brand-new workspace starts its own onboarding flow cleanly
    await expect(
      page.getByRole("heading", { name: "Connect Your Platform Accounts" }),
    ).toBeVisible({
      timeout: 15000,
    });
    expect(consoleErrors).toEqual([]);
  });
});
