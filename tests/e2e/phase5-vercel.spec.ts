import { expect, test } from "@playwright/test";
import { connectAllProvidersViaWizard } from "./helpers/onboard";

test.describe("Phase 5 — Vercel Automation", () => {
  test("protects launchcraft.dev with Cloudflare and connects it to a Vercel project with dynamic DNS reconciliation", async ({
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
