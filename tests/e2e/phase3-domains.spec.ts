import { expect, test } from "@playwright/test";
import { connectAllProvidersViaWizard } from "./helpers/onboard";

test.describe("Phase 3 — Unified Domain Discovery & Manager", () => {
  test("discovers and deduplicates domains, filters cleanly, inspects DNS detail, and renders cleanly on mobile & desktop", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    // Complete mandatory 5-step onboarding & initial sync
    await connectAllProvidersViaWizard(page);

    await expect(page).toHaveURL("/domains");
    await expect(
      page.getByRole("heading", { name: "Unified Domain Manager" }),
    ).toBeVisible();
    await expect(page.getByText("acmecloud.io").first()).toBeVisible({
      timeout: 20000,
    });
    await expect(page.getByText("launchcraft.dev").first()).toBeVisible();

    // Confirm acmecloud.io is deduplicated into a single row in the desktop table
    const tableAcmeCount = await page
      .locator("table tbody tr")
      .filter({ hasText: "acmecloud.io" })
      .count();
    expect(tableAcmeCount).toBe(1);

    // Search filter + URL query sync
    await page.getByLabel("Search domains").fill("launchcraft");
    await expect(page).toHaveURL(/q=launchcraft/, { timeout: 10000 });
    await expect(
      page.locator("table tbody tr").filter({ hasText: "launchcraft.dev" }),
    ).toHaveCount(1);
    await expect(
      page.locator("table tbody tr").filter({ hasText: "acmecloud.io" }),
    ).toHaveCount(0);

    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(page.getByText("acmecloud.io").first()).toBeVisible({
      timeout: 10000,
    });

    // Add manual domain
    await page.getByRole("button", { name: "Add Domain" }).click();
    await page.getByLabel("Domain Name").fill("manual-edge.io");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Add Domain" })
      .click();
    await expect(page.getByText("manual-edge.io").first()).toBeVisible({
      timeout: 10000,
    });

    // Inspect acmecloud.io in Domain Detail Sheet
    await page
      .locator("table tbody tr")
      .filter({ hasText: "acmecloud.io" })
      .getByRole("button", { name: "Inspect" })
      .click();

    const sheet = page.getByRole("dialog");
    await expect(sheet).toBeVisible();
    await expect(sheet.getByText("cf_zone_acmecloud")).toBeVisible({
      timeout: 10000,
    });
    await sheet.getByRole("tab", { name: /DNS Records/ }).click();
    await expect(sheet.getByText("aspmx.l.google.com").first()).toBeVisible();
    await expect(sheet.getByText("Preserved").first()).toBeVisible();

    // Close Sheet cleanly
    await sheet.getByRole("button", { name: "Close" }).click();
    await expect(sheet).toHaveCount(0);

    // Verify all 4 viewports have zero horizontal overflow
    for (const vp of [
      { width: 1440, height: 900 },
      { width: 1024, height: 768 },
      { width: 768, height: 1024 },
      { width: 375, height: 812 },
    ]) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(120);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(overflow, `Overflow at ${vp.width}x${vp.height}`).toBe(false);
    }

    // Confirm mobile card Inspect action is accessible on 375px
    await expect(
      page.getByRole("button", { name: "Inspect Domain" }).first(),
    ).toBeVisible();

    expect(consoleErrors).toEqual([]);
  });
});
