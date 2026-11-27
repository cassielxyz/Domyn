import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.PLAYWRIGHT_PORT ?? 3100);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const EPHEMERAL_AUTH_SECRET =
  process.env.BETTER_AUTH_SECRET ?? crypto.randomBytes(32).toString("base64");
const EPHEMERAL_MASTER_KEY =
  process.env.DOMYN_MASTER_KEY ?? crypto.randomBytes(32).toString("base64");

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 90000,
  use: {
    baseURL: BASE_URL,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: `pnpm exec next build && pnpm exec next start --port ${PORT} --hostname 127.0.0.1`,
    url: `${BASE_URL}/api/health`,
    reuseExistingServer: false,
    timeout: 180000,
    env: {
      ...process.env,
      NODE_ENV: "production",
      BETTER_AUTH_URL: BASE_URL,
      NEXT_PUBLIC_APP_URL: BASE_URL,
      BETTER_AUTH_SECRET: EPHEMERAL_AUTH_SECRET,
      DOMYN_MASTER_KEY: EPHEMERAL_MASTER_KEY,
      DOMYN_DB_MODE: "pglite",
      DOMYN_PGLITE_PATH: path.join(os.tmpdir(), `domyn-e2e-pglite-${PORT}`),
      DOMYN_PROVIDER_MODE: "mock",
      DOMYN_LOCAL_HTTP: "1",
      DOMYN_AUTH_GLOBAL_LIMIT: "500",
      DOMYN_AUTH_SIGNUP_LIMIT: "100",
      DOMYN_AUTH_SIGNIN_LIMIT: "100",
    },
  },
});
