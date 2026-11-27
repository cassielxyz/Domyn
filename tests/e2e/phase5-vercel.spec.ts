import { expect, test } from "@playwright/test";

test.describe("Phase 5 — Vercel Automation", () => {
  test("protects launchcraft.dev with Cloudflare and connects it to a Vercel project with dynamic DNS reconciliation", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    const email = `vercel-${Date.now()}@domyn.test`;
    await page.goto("/register");
    await page.getByLabel("Full name").fill("Taylor Brooks");
    await page.getByLabel("Work email").fill(email);
    await page.getByLabel("Password").fill("DomynSecurePassphrase2026!");
    await page.getByRole("button", { name: "Create Account" }).click();
    await expect(page).toHaveURL("/", { timeout: 30000 });

    // Connect GoDaddy, Cloudflare, and Vercel
    await page.getByRole("link", { name: "Providers" }).first().click();
    await expect(page).toHaveURL("/providers");

    await page.getByRole("button", { name: "Connect GoDaddy" }).click();
    await page.getByLabel("Personal Access Token").fill("gd_pat_e2e_v_1111");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Connect GoDaddy" })
      .click();
    await expect(page.getByText("gd_••••1111")).toBeVisible({ timeout: 15000 });

    await page.getByRole("button", { name: "Connect Cloudflare" }).click();
    await page.getByLabel("Scoped API Token").fill("cf_pat_e2e_v_2222");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Connect Cloudflare" })
      .click();
    await expect(page.getByText("cf_••••2222")).toBeVisible({ timeout: 15000 });

    await page.getByRole("button", { name: "Connect Vercel" }).click();
    await page
      .getByRole("dialog")
      .getByLabel("Access Token")
      .fill("vc_pat_e2e_v_3333");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Connect Vercel" })
      .click();
    await expect(page.getByText("vc_••••3333")).toBeVisible({ timeout: 15000 });

    // Sync domains and open launchcraft.dev
    await page.getByRole("link", { name: "Domains" }).first().click();
    await expect(page).toHaveURL("/domains");
    await page.getByRole("button", { name: "Sync Providers" }).first().click();
    await expect(page.getByText("launchcraft.dev").first()).toBeVisible({
      timeout: 20000,
    });

    await page
      .locator("table tbody tr")
      .filter({ hasText: "launchcraft.dev" })
      .getByRole("button", { name: "Inspect" })
      .click();

    const sheet = page.getByRole("dialog");
    await expect(sheet).toBeVisible();

    // Protect with Cloudflare first
    await sheet.getByRole("button", { name: "Protect with Cloudflare" }).click();
    await expect(
      sheet.getByText("Explicit Approval Required Before Nameserver Cutover"),
    ).toBeVisible({ timeout: 15000 });
    await sheet
      .getByRole("button", { name: "Approve & Apply Nameservers" })
      .click();
    await expect(
      sheet.getByText(/Universal SSL active/).first(),
    ).toBeVisible({ timeout: 20000 });

    // Attach Vercel Project using VercelAttachPanel
    await expect(
      sheet.getByRole("button", { name: "Connect to Vercel Project" }),
    ).toBeVisible({ timeout: 15000 });
    await sheet
      .getByRole("button", { name: "Connect to Vercel Project" })
      .click();

    await expect(
      sheet.getByText(/verified active on Vercel/i).first(),
    ).toBeVisible({ timeout: 20000 });
    await expect(sheet.getByText("Verified Ready").first()).toBeVisible({
      timeout: 15000,
    });

    await sheet.getByRole("button", { name: "Close" }).click();
    await expect(
      page
        .locator("table tbody tr")
        .filter({ hasText: "launchcraft.dev" })
        .getByText("connected"),
    ).toBeVisible({ timeout: 10000 });

    // Mobile responsive check
    await page.setViewportSize({ width: 375, height: 812 });
    await page.waitForTimeout(100);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(overflow).toBe(false);

    expect(consoleErrors).toEqual([]);
  });
});
