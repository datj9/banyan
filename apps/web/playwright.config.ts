/**
 * Playwright configuration for @hr/web E2E tests.
 *
 * Prerequisites (must be running or started by webServer):
 *   - API on http://localhost:3000 (pnpm --filter @hr/api dev)
 *   - Web on http://localhost:5173 (pnpm --filter @hr/web dev)
 *   - Postgres seeded with at least the admin bootstrap user
 *
 * Projects:
 *   auth setup  — runs e2e/auth.setup.ts, logs in per role, writes .auth/*.json
 *   chromium    — runs all *.spec.ts, depends on auth setup
 *
 * Tags:
 *   @smoke      — sub-3-minute subset; runs on every MR in CI
 *   @regression — full suite; runs nightly
 */

import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  // Specs run serially by default; per-spec parallelism can be enabled once
  // each spec is self-contained with its own seeded data.
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: [
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
    ['list'],
  ],
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },

  projects: [
    {
      name: 'auth setup',
      testMatch: /auth\.setup\.ts/,
    },
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      dependencies: ['auth setup'],
    },
  ],

  webServer: [
    {
      // NestJS API + Postgres must be reachable.
      // Locally: pnpm --filter @hr/api dev (or infra:up + db:migrate already done)
      command: 'pnpm --filter @hr/api dev',
      url: 'http://localhost:3000/api/health',
      reuseExistingServer: !process.env.CI,
      timeout: 90_000,
    },
    {
      // Vite dev server with /api proxy to :3000.
      command: 'pnpm --filter @hr/web dev',
      url: 'http://localhost:5173',
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
  ],
});
