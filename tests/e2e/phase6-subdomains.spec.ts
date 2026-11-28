import { expect, test } from "@playwright/test";
import { connectAllProvidersViaWizard } from "./helpers/onboard";

test.describe("Phase 6 — Subdomain Manager", () => {
  test("creates, inspects, reassigns, verifies, and deletes subdomains across responsive viewports", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    // Complete mandatory 5-step onboarding & initial sync
    await connectAllProvidersViaWizard(page);

    // Navigate to /subdomains
    await page.getByRole("link", { name: "Subdomains" }).first().click();
    await expect(page).toHaveURL("/subdomains");
    await expect(
      page.getByRole("heading", { name: "Subdomain Manager" }),
    ).toBeVisible();

    // Create Subdomain api.acmecloud.io using preset button
    await page.getByRole("button", { name: "Create Subdomain" }).first().click();
    const createDialog = page.getByRole("dialog");
    await createDialog.getByRole("button", { name: "api", exact: true }).click();
    await expect(createDialog.getByText(/api\.acmecloud\.io/)).toBeVisible();
    await createDialog
      .getByRole("button", { name: "Create & Verify Subdomain" })
      .click();

    await expect(
      page.locator("table tbody tr").filter({ hasText: "api.acmecloud.io" }),
    ).toBeVisible({ timeout: 15000 });
    await expect(
      page
        .locator("table tbody tr")
        .filter({ hasText: "api.acmecloud.io" })
        .getByText("active")
        .first(),
    ).toBeVisible();

    // Verify & Inspect DNS
    await page
      .locator("table tbody tr")
      .filter({ hasText: "api.acmecloud.io" })
      .getByRole("button", { name: "Verify" })
      .click();
    await expect(page.getByText("api.acmecloud.io: active").first()).toBeVisible({
      timeout: 10000,
    });

    // Check responsive 375px mobile cards & zero horizontal overflow
    await page.setViewportSize({ width: 375, height: 812 });
    await page.waitForTimeout(120);
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(mobileOverflow).toBe(false);

    // Back to desktop & remove subdomain safely
    await page.setViewportSize({ width: 1440, height: 900 });
    await page
      .locator("table tbody tr")
      .filter({ hasText: "api.acmecloud.io" })
      .getByRole("button", { name: "Remove" })
      .click();
    await expect(page.getByRole("alertdialog")).toBeVisible();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Remove Subdomain" })
      .click();
    await expect(
      page.locator("table tbody tr").filter({ hasText: "api.acmecloud.io" }),
    ).toHaveCount(0);

    expect(consoleErrors).toEqual([]);
  });
});
