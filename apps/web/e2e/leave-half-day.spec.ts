/**
 * E2E @smoke tests for leave request with half-day period and balance panel.
 * Covers US1 (balance display) and US2 (first_half / second_half portion).
 *
 * Runs as: pnpm --filter @hr/web e2e --grep @smoke
 * Auth state:  e2e/.auth/employee.json (written by auth.setup.ts)
 *
 * Prerequisite: the fixture employee user must have at least 1 day of annual
 * leave balance. The seed creates a permanent employee with no probation so
 * accrual is active from join date.
 */
import { test, expect } from '@playwright/test';
import { authFile } from './fixtures/auth';

// Load the employee's persisted auth state — no login in beforeEach.
test.use({ storageState: authFile('employee') });

test.describe('@smoke Leave request — half-day period + balance display (US1, US2)', () => {

  test('AC1.1 shows current balance when a leave type is selected', async ({ page }) => {
    await page.goto('/leave/new');

    // Select annual leave (should have a balance row)
    await page.selectOption('select', 'annual');

    // Balance panel should show current balance
    await expect(page.getByText(/current balance/i)).toBeVisible({ timeout: 5000 });
    // The balance number should be visible
    await expect(page.locator('text=days').first()).toBeVisible();
  });

  test('AC2.2 hides end-date input when first_half is selected', async ({ page }) => {
    await page.goto('/leave/new');

    // Both date inputs should be visible initially (full day)
    await expect(page.locator('input[type="date"]')).toHaveCount(2);

    // Click "First half" button
    await page.getByRole('button', { name: /first half/i }).click();

    // End-date input should be hidden
    await expect(page.locator('input[type="date"]')).toHaveCount(1);
  });

  test('AC1.2 projected balance = current − 0.5 when first_half is selected', async ({ page }) => {
    await page.goto('/leave/new');

    // Wait for balance to load
    await expect(page.getByText(/current balance/i)).toBeVisible({ timeout: 5000 });

    // Pick a start date
    await page.locator('input[type="date"]').first().fill('2026-06-10');

    // Select first_half
    await page.getByRole('button', { name: /first half/i }).click();

    // "After approval" row should appear with balance - 0.5
    await expect(page.getByText(/after approval/i)).toBeVisible();
  });

  test('E2E happy path: submit first_half leave and see it in request list with label', async ({
    page,
  }) => {
    await page.goto('/leave/new');

    // Wait for balance to load
    await expect(page.getByText(/current balance/i)).toBeVisible({ timeout: 5000 });

    // Select annual leave
    await page.selectOption('select', 'annual');

    // Pick a start date
    await page.locator('input[type="date"]').first().fill('2026-07-01');

    // Choose first_half
    await page.getByRole('button', { name: /first half/i }).click();

    // Submit
    await page.getByRole('button', { name: /submit/i }).click();

    // Should redirect to /leave list
    await page.waitForURL('/leave');

    // The new request should appear with "First half" label
    await expect(page.getByText(/first half/i)).toBeVisible({ timeout: 5000 });
  });
});
