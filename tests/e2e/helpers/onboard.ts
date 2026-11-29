import { expect, type Page } from "@playwright/test";

export interface WizardOnboardOptions {
  /**
   * When true (default), also connects Namecheap & Name.com optional steps so
   * downstream multi-provider tests see all 5 mock domains. When false, skips
   * optional steps after connecting Required providers (GoDaddy, Cloudflare, Vercel).
   */
  includeOptional?: boolean;
}

/**
 * Completes the onboarding wizard in exact required order:
 * Required: GoDaddy -> Cloudflare -> Vercel
 * Optional: Namecheap -> Name.com
 */
export async function connectAllProvidersViaWizard(
  page: Page,
  options: WizardOnboardOptions = {},
): Promise<void> {
  const includeOptional = options.includeOptional ?? true;

  await page.goto("/");

  await expect(page).toHaveTitle("dymn");
  await expect(page.getByText("Connect Your Platform Accounts")).toBeVisible();
  await expect(page.getByText("Step 1 of 5")).toBeVisible();
  await expect(page.getByText(/Skip GoDaddy/i)).toHaveCount(0);

  // Step 1 (Required): GoDaddy
  await expect(
    page.getByRole("button", { name: /Sign in to GoDaddy/i }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Paste API Key & Token \(Step-by-Step\)/i }),
  ).toBeVisible();
  await page.getByLabel("Personal Access Token").fill("gd_pat_onboard_1111");
  await page.getByRole("button", { name: /Verify & Connect GoDaddy/i }).click();

  // Step 2 (Required): Cloudflare
  await expect(page.getByText("Step 2 of 5")).toBeVisible();
  await expect(page.getByText("33% required complete")).toBeVisible();
  await expect(page.getByText(/Skip Cloudflare/i)).toHaveCount(0);
  await page.getByLabel("Scoped API Token").fill("cf_tok_onboard_4444");
  await page
    .getByRole("button", { name: /Verify & Connect Cloudflare/i })
    .click();

  // Step 3 (Required): Vercel
  await expect(page.getByText("Step 3 of 5")).toBeVisible();
  await expect(page.getByText("67% required complete")).toBeVisible();
  await expect(page.getByText(/Skip Vercel/i)).toHaveCount(0);
  await page.getByLabel("Access Token").fill("vc_tok_onboard_5555");
  await page.getByRole("button", { name: /Verify & Connect Vercel/i }).click();

  // Step 4 (Optional): Namecheap
  await expect(page.getByText("Step 4 of 5")).toBeVisible();
  await expect(page.getByText("100% required complete")).toBeVisible();
  await expect(page.getByText("Namecheap API Access Gate")).toBeVisible();

  if (!includeOptional) {
    await page
      .getByRole("button", { name: /Skip Namecheap \(Optional\)/i })
      .click();
    await expect(page.getByText("Step 5 of 5")).toBeVisible();
    await page.getByRole("button", { name: /Skip & Launch dymn/i }).click();
    await expect(page).toHaveURL(/\/domains/);
    await expect(page.getByText("acmecloud.io").first()).toBeVisible();
    return;
  }

  await page.getByLabel("ApiUser").fill("acme_nc");
  await page.getByLabel("ApiKey").fill("nc_key_onboard_2222");
  await page.getByLabel("Whitelisted ClientIp (IPv4)").fill("203.0.113.10");
  await page
    .getByRole("button", { name: /Verify & Connect Namecheap/i })
    .click();

  // Step 5 (Optional): Name.com
  await expect(page.getByText("Step 5 of 5")).toBeVisible();
  await page.getByLabel("Name.com Username").fill("acme_nm");
  await page.getByLabel("API Token").fill("nm_tok_onboard_3333");
  await page
    .getByRole("button", { name: /Connect Name\.com & Launch dymn/i })
    .click();

  await expect(page).toHaveURL(/\/domains/);
  await expect(page.getByText("acmecloud.io").first()).toBeVisible();
}
