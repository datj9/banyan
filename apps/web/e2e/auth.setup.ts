/**
 * Per-role authentication setup for Playwright.
 *
 * Runs as the `auth setup` project before any spec project.
 * Logs in once per role via the real web login UI and persists the
 * browser storageState (cookies + localStorage) to e2e/.auth/<role>.json.
 *
 * Specs load the appropriate state via:
 *   import { authFile } from './fixtures/auth';
 *   test.use({ storageState: authFile('employee') });
 *
 * The refresh-token cookie (hr_rt) is included in storageState, so the
 * SPA can silently re-issue an access token on page load without re-login.
 */

import { test as setup, expect } from '@playwright/test';
import { ensureFixtureUsers } from './fixtures/seed';
import { FIXTURE_USERS, type E2ERole } from './fixtures/credentials';
import { authFile } from './fixtures/auth';

// Seed fixture users before any login attempt.
// Uses beforeAll so it runs once for the entire setup project.
setup.beforeAll(async () => {
  await ensureFixtureUsers();
});

const roleEntries = Object.entries(FIXTURE_USERS) as [E2ERole, (typeof FIXTURE_USERS)[E2ERole]][];

for (const [role, creds] of roleEntries) {
  setup(`authenticate as ${role}`, async ({ page }) => {
    await page.goto('/login');

    // Use type-based selectors: the login form labels are not htmlFor-linked.
    await page.locator('input[type="email"]').fill(creds.email);
    await page.locator('input[type="password"]').fill(creds.password);
    await page.getByRole('button', { name: /sign in/i }).click();

    // Wait until the SPA redirects away from /login.
    await expect(page).not.toHaveURL(/\/login/, { timeout: 10_000 });

    await page.context().storageState({ path: authFile(role) });
  });
}
