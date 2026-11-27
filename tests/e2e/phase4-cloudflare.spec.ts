import { expect, test } from "@playwright/test";

test.describe("Phase 4 — Autonomous Cloudflare Protection", () => {
  test("walks through Protect with Cloudflare, enforces explicit NS approval, preserves MX/SPF, and verifies active protection", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    // Register & connect GoDaddy + Cloudflare
    const email = `cfprotect-${Date.now()}@domyn.test`;
    await page.goto("/register");
    await page.getByLabel("Full name").fill("Marcus Chen");
    await page.getByLabel("Work email").fill(email);
    await page.getByLabel("Password").fill("DomynSecurePassphrase2026!");
    await page.getByRole("button", { name: "Create Account" }).click();
    await expect(page).toHaveURL("/", { timeout: 30000 });

    await page.getByRole("link", { name: "Providers" }).first().click();
    await expect(page).toHaveURL("/providers");

    await page.getByRole("button", { name: "Connect GoDaddy" }).click();
    await page.getByLabel("Personal Access Token").fill("gd_pat_cf_e2e_1111");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Connect GoDaddy" })
      .click();
    await expect(page.getByText("gd_••••1111")).toBeVisible({ timeout: 15000 });

    await page.getByRole("button", { name: "Connect Cloudflare" }).click();
    await page.getByLabel("Scoped API Token").fill("cf_pat_cf_e2e_2222");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Connect Cloudflare" })
      .click();
    await expect(page.getByText("cf_••••2222")).toBeVisible({ timeout: 15000 });

    // Sync domains
    await page.getByRole("link", { name: "Domains" }).first().click();
    await expect(page).toHaveURL("/domains");
    await page.getByRole("button", { name: "Sync Providers" }).first().click();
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

    // Start Protect with Cloudflare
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
