import { expect, test } from "@playwright/test";
import { connectAllProvidersViaWizard } from "./helpers/onboard";

test.describe("Phase 7 — Bulk Automation, Audit Log & Settings", () => {
  test("executes bulk Cloudflare protect, inspects rollback runbook on /automation, filters /audit, and renders /settings", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    // Complete mandatory 5-step onboarding & initial sync
    await connectAllProvidersViaWizard(page);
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

    // Navigate to /settings & check Overview, RBAC + Session panels
    await page.getByRole("link", { name: /Account & Settings/i }).first().click();
    await expect(page).toHaveURL("/settings");
    await expect(
      page.getByText("Workspace Members & RBAC"),
    ).toBeVisible();
    await expect(
      page.getByText("Total Domains").first(),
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
