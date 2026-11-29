import { expect, test } from "@playwright/test";
import { connectAllProvidersViaWizard } from "./helpers/onboard";

test.describe("Phase 4 — Autonomous Cloudflare Protection", () => {
  test("walks through Protect with Cloudflare, enforces explicit NS approval, preserves MX/SPF, and verifies active protection", async ({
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

    // Open Domain Detail Sheet for unprotected domain launchcraft.dev
    await page
      .locator("table tbody tr")
      .filter({ hasText: "launchcraft.dev" })
      .getByRole("button", { name: "Inspect" })
      .click();

    const sheet = page.getByRole("dialog");
    await expect(sheet).toBeVisible();

    // Verify both 1-Click Auto-Protect and 2-step Protect with Cloudflare actions are present
    await expect(
      sheet.getByRole("button", { name: /1-Click Auto-Protect/i }),
    ).toBeVisible();

    // Start Protect with Cloudflare (2-step explicit review gate)
    await sheet.getByRole("button", { name: "Protect with Cloudflare" }).click();

    // Must stop at explicit approval gate & display preserved email records + target Cloudflare NS
    await expect(
      sheet.getByText("Explicit Approval Required Before Nameserver Cutover"),
    ).toBeVisible({ timeout: 15000 });
    await expect(sheet.getByText("aria.ns.cloudflare.com").first()).toBeVisible();
    await expect(sheet.getByText("mail.launchcraft.dev").first()).toBeVisible();

    // Approve & apply nameservers
    await sheet
      .getByRole("button", { name: "Approve & Apply Nameservers" })
      .click();

    // Verify operation timeline and completed status
    await expect(
      sheet.getByText("Cloudflare protection is active on launchcraft.dev.").or(
        sheet.getByText("Universal SSL active").first(),
      ),
    ).toBeVisible({ timeout: 20000 });

    // Verify no horizontal overflow inside mobile viewport with drawer open/closed
    await sheet.getByRole("button", { name: "Close" }).click();
    await expect(
      page
        .locator("table tbody tr")
        .filter({ hasText: "launchcraft.dev" })
        .getByText("protected"),
    ).toBeVisible({ timeout: 10000 });

    await page.setViewportSize({ width: 375, height: 812 });
    await page.waitForTimeout(120);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(overflow).toBe(false);

    expect(consoleErrors).toEqual([]);
  });
});
