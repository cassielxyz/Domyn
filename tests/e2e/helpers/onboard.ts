import { expect, type Page } from "@playwright/test";

/**
 * Completes the mandatory 5-step sequential platform login wizard
 * (`GoDaddy -> Namecheap -> Name.com -> Cloudflare -> Vercel`) using
 * deterministic mock-provider credentials so protected dashboard routes unlock.
 */
export async function connectAllProvidersViaWizard(page: Page): Promise<void> {
  await page.goto("/");

  await expect(page.getByText("Connect Your Platform Accounts")).toBeVisible();
  await expect(page.getByText("Step 1 of 5")).toBeVisible();
  await expect(page.getByText("Skip GoDaddy")).toHaveCount(0);

  // Step 1: GoDaddy
  await expect(
    page.getByRole("button", { name: /Sign in to GoDaddy/i }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Paste API Key & Token \(Step-by-Step\)/i }),
  ).toBeVisible();
  await page.getByLabel("Personal Access Token").fill("gd_pat_onboard_1111");
  await page.getByRole("button", { name: /Verify & Connect GoDaddy/i }).click();

  // Step 2: Namecheap
  await expect(page.getByText("Step 2 of 5")).toBeVisible();
  await expect(page.getByText("20% complete")).toBeVisible();
  await page.getByLabel("ApiUser").fill("acme_nc");
  await page.getByLabel("ApiKey").fill("nc_key_onboard_2222");
  await page.getByLabel("Whitelisted ClientIp (IPv4)").fill("203.0.113.10");
  await page.getByRole("button", { name: /Verify & Connect Namecheap/i }).click();

  // Step 3: Name.com
  await expect(page.getByText("Step 3 of 5")).toBeVisible();
  await expect(page.getByText("40% complete")).toBeVisible();
  await page.getByLabel("Name.com Username").fill("acme_nm");
  await page.getByLabel("API Token").fill("nm_tok_onboard_3333");
  await page.getByRole("button", { name: /Verify & Connect Name\.com/i }).click();

  // Step 4: Cloudflare
  await expect(page.getByText("Step 4 of 5")).toBeVisible();
  await expect(page.getByText("60% complete")).toBeVisible();
  await page.getByLabel("Scoped API Token").fill("cf_tok_onboard_4444");
  await page.getByRole("button", { name: /Verify & Connect Cloudflare/i }).click();

  // Step 5: Vercel
  await expect(page.getByText("Step 5 of 5")).toBeVisible();
  await expect(page.getByText("80% complete")).toBeVisible();
  await page.getByLabel("Access Token").fill("vc_tok_onboard_5555");
  await page
    .getByRole("button", { name: /Connect Vercel & Launch Domyn/i })
    .click();

  await expect(page).toHaveURL(/\/domains/);
  await expect(page.getByText("acmecloud.io").first()).toBeVisible();
}
