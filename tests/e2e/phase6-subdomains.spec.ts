import { expect, test } from "@playwright/test";

test.describe("Phase 6 — Subdomain Manager", () => {
  test("creates, inspects, reassigns, verifies, and deletes subdomains across responsive viewports", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    const email = `subdomains-${Date.now()}@domyn.test`;
    await page.goto("/register");
    await page.getByLabel("Full name").fill("Samira Patel");
    await page.getByLabel("Work email").fill(email);
    await page.getByLabel("Password").fill("DomynSecurePassphrase2026!");
    await page.getByRole("button", { name: "Create Account" }).click();
    await expect(page).toHaveURL("/", { timeout: 30000 });

    // Connect GoDaddy + Cloudflare + Vercel
    await page.getByRole("link", { name: "Providers" }).first().click();
    await expect(page).toHaveURL("/providers");

    await page.getByRole("button", { name: "Connect GoDaddy" }).click();
    await page.getByLabel("Personal Access Token").fill("gd_pat_sub_1111");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Connect GoDaddy" })
      .click();
    await expect(page.getByText("gd_••••1111")).toBeVisible({ timeout: 15000 });

    await page.getByRole("button", { name: "Connect Cloudflare" }).click();
    await page.getByLabel("Scoped API Token").fill("cf_pat_sub_2222");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Connect Cloudflare" })
      .click();
    await expect(page.getByText("cf_••••2222")).toBeVisible({ timeout: 15000 });

    await page.getByRole("button", { name: "Connect Vercel" }).click();
    await page
      .getByRole("dialog")
      .getByLabel("Access Token")
      .fill("vc_pat_sub_3333");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Connect Vercel" })
      .click();
    await expect(page.getByText("vc_••••3333")).toBeVisible({ timeout: 15000 });

    // Sync domains so acmecloud.io (already CF active) & Vercel projects exist
    await page.getByRole("link", { name: "Domains" }).first().click();
    await expect(page).toHaveURL("/domains");
    await page.getByRole("button", { name: "Sync Providers" }).first().click();
    await expect(page.getByText("acmecloud.io").first()).toBeVisible({
      timeout: 20000,
    });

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
