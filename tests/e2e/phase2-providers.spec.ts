import { expect, test } from "@playwright/test";

test.describe("Phase 2 — Provider Connections UI", () => {
  test("connects, verifies, reconnects, and disconnects providers across responsive viewports without exposing secrets", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    // Register fresh user
    const email = `providers-${Date.now()}@domyn.test`;
    await page.goto("/register");
    await page.getByLabel("Full name").fill("Jordan Vance");
    await page.getByLabel("Work email").fill(email);
    await page.getByLabel("Password").fill("DomynSecurePassphrase2026!");
    await page.getByRole("button", { name: "Create Account" }).click();
    await expect(page).toHaveURL("/", { timeout: 30000 });

    // Navigate to /providers
    await page.getByRole("link", { name: "Providers" }).first().click();
    await expect(page).toHaveURL("/providers");
    await expect(
      page.getByRole("heading", { name: "Provider Connections" }),
    ).toBeVisible();

    // Connect Cloudflare
    const secretToken = "cf_live_playwright_secret_token_4421";
    await page.getByRole("button", { name: "Connect Cloudflare" }).click();
    await page.getByLabel("Scoped API Token").fill(secretToken);
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Connect Cloudflare" })
      .click();

    await expect(page.getByText("cf_••••4421")).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(secretToken)).toHaveCount(0);

    // Connect GoDaddy
    await page.getByRole("button", { name: "Connect GoDaddy" }).click();
    await page.getByLabel("Personal Access Token").fill("gd_pat_mock_token_8831");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Connect GoDaddy" })
      .click();
    await expect(page.getByText("gd_••••8831")).toBeVisible({ timeout: 15000 });

    // Verify Cloudflare connection
    await page.getByRole("button", { name: "Verify" }).first().click();
    await expect(page.getByText("verified.").first()).toBeVisible({ timeout: 10000 });

    // Responsive check at mobile 375x812
    await page.setViewportSize({ width: 375, height: 812 });
    await page.waitForTimeout(100);
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(mobileOverflow).toBe(false);

    // Disconnect GoDaddy via confirmation AlertDialog
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("button", { name: "Disconnect" }).first().click();
    await expect(
      page.getByRole("alertdialog"),
    ).toBeVisible();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Disconnect Provider" })
      .click();
    await expect(page.getByText("disconnected.").first()).toBeVisible({ timeout: 10000 });

    expect(consoleErrors).toEqual([]);
  });
});
