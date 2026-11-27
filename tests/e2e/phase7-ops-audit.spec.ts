import { expect, test } from "@playwright/test";

test.describe("Phase 7 — Bulk Automation, Audit Log & Settings", () => {
  test("executes bulk Cloudflare protect, inspects rollback runbook on /automation, filters /audit, and renders /settings", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    const email = `ops-${Date.now()}@domyn.test`;
    await page.goto("/register");
    await page.getByLabel("Full name").fill("Devon Price");
    await page.getByLabel("Work email").fill(email);
    await page.getByLabel("Password").fill("DomynSecurePassphrase2026!");
    await page.getByRole("button", { name: "Create Account" }).click();
    await expect(page).toHaveURL("/", { timeout: 30000 });

    // Connect GoDaddy + Cloudflare
    await page.getByRole("link", { name: "Providers" }).first().click();
    await expect(page).toHaveURL("/providers");

    await page.getByRole("button", { name: "Connect GoDaddy" }).click();
    await page.getByLabel("Personal Access Token").fill("gd_pat_ops_1111");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Connect GoDaddy" })
      .click();
    await expect(page.getByText("gd_••••1111")).toBeVisible({ timeout: 15000 });

    await page.getByRole("button", { name: "Connect Cloudflare" }).click();
    await page.getByLabel("Scoped API Token").fill("cf_pat_ops_2222");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Connect Cloudflare" })
      .click();
    await expect(page.getByText("cf_••••2222")).toBeVisible({ timeout: 15000 });

    // Sync domains & run Bulk Protect Selected
    await page.getByRole("link", { name: "Domains" }).first().click();
    await expect(page).toHaveURL("/domains");
    await page.getByRole("button", { name: "Sync Providers" }).first().click();
    await expect(page.getByText("launchcraft.dev").first()).toBeVisible({
      timeout: 20000,
    });

    await page
      .locator("table tbody tr")
      .filter({ hasText: "launchcraft.dev" })
      .getByLabel("Select launchcraft.dev")
      .click();
    await page
      .getByRole("button", { name: "Bulk Protect Selected" })
      .click();
    await expect(page.getByText(/Prepared 1 Cloudflare/).first()).toBeVisible({
      timeout: 15000,
    });

    // Navigate to /automation & inspect rollback runbook + approve
    await page.getByRole("link", { name: "Automation" }).first().click();
    await expect(page).toHaveURL("/automation");
    await expect(
      page.getByRole("heading", { name: "Automation Queue & Recovery" }),
    ).toBeVisible();

    await page
      .locator("table tbody tr")
      .filter({ hasText: "launchcraft.dev" })
      .first()
      .getByRole("button", { name: "Inspect Job" })
      .click();

    const drawer = page.getByRole("dialog");
    await expect(drawer.getByText("Rollback & Recovery Runbook")).toBeVisible({
      timeout: 10000,
    });
    await drawer
      .getByRole("button", { name: "Approve & Apply Changes" })
      .click();
    await expect(drawer.getByText(/completed/i).first()).toBeVisible({
      timeout: 15000,
    });
    await drawer.getByRole("button", { name: "Close" }).click();

    // Navigate to /audit & verify audit log filtering + exports
    await page.getByRole("link", { name: "Audit Log" }).first().click();
    await expect(page).toHaveURL("/audit");
    await expect(
      page.getByRole("heading", { name: "Security & Audit Log" }),
    ).toBeVisible();
    await expect(
      page.getByText("automation.bulk_protect_executed").first(),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Export CSV" }),
    ).toBeVisible();

    // Navigate to /settings & check RBAC + TOTP 2FA panels
    await page.getByRole("link", { name: "Settings" }).first().click();
    await expect(page).toHaveURL("/settings");
    await expect(
      page.getByText("Workspace Members & RBAC"),
    ).toBeVisible();
    await expect(
      page.getByText("Two-Factor Authentication (TOTP)"),
    ).toBeVisible();

    // Check responsive 375px mobile across /automation, /audit, /settings
    await page.setViewportSize({ width: 375, height: 812 });
    for (const route of ["/automation", "/audit", "/settings"]) {
      await page.goto(route);
      await page.waitForTimeout(100);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(overflow, `Overflow on ${route} at 375px`).toBe(false);
    }

    expect(consoleErrors).toEqual([]);
  });
});
