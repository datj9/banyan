/**
 * Integration test — PATCH /admin/leave-policy/:scope propagates to /leave/balances.
 *
 * Phase 1 feedback loop from .devkit/diagnose.md. Covers R1 (soft-delete),
 * R2 (add new specialQuota), and R3 (re-add previously-removed type) in one
 * request cycle with a real Postgres testcontainer and the full Nest DI graph.
 *
 * Run: pnpm -F api test:integration -- leave-policy.controller.integration
 */

import 'reflect-metadata';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { and, eq } from 'drizzle-orm';
import {
  startPostgresContainer,
  stopPostgresContainer,
  type ContainerHandle,
} from '@test/postgres-container';
import { bootIntegrationApp, shutdownIntegrationApp, type IntegrationApp } from '@test/app-factory';
import { loginAs, fixtureUser, resetAuthFixtureCache } from '@test/auth';
import { DB, type Db } from '@/db/db.module';
import { employees, leaveBalances, leaveRequests } from '@/db/schema';

// Return the first occurrence of `dayOfWeek` (0=Sun..6=Sat) in `year` as a UTC date.
// Used to pin leave_request fixtures to known weekdays so sumUsedSpecial counts
// them as 1 day each regardless of when in the calendar year the test runs.
function firstWeekdayOfYear(year: number, dayOfWeek: number): Date {
  const d = new Date(Date.UTC(year, 0, 1));
  while (d.getUTCDay() !== dayOfWeek) d.setUTCDate(d.getUTCDate() + 1);
  return d;
}

// ── Explicit response shape types — no `any` ─────────────────────────────────

interface BalanceView {
  id: string;
  total: number;
  used: number;
  balance: number;
}

interface BalancesResponse {
  balances: BalanceView[];
}

interface PatchPolicySuccess {
  policy: Record<string, unknown>;
  syncedAt: string;
  syncedEmployees: number;
}

interface PatchPolicyFailure {
  policy: Record<string, unknown>;
  syncFailed: true;
  error: string;
}

type PatchPolicyResponse = PatchPolicySuccess | PatchPolicyFailure;

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Narrow helper so TypeScript confirms the happy-path branch. */
function assertPatchSuccess(body: PatchPolicyResponse): asserts body is PatchPolicySuccess {
  if ('syncFailed' in body && body.syncFailed) {
    throw new Error(`PATCH sync failed unexpectedly: ${body.error}`);
  }
}

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('PATCH /admin/leave-policy/global → /leave/balances propagation (HR-20)', () => {
  let container: ContainerHandle;
  let integration: IntegrationApp;
  let db: Db;

  // The employee fixture's ID — needed for direct DB assertions.
  let employeeId: string;

  beforeAll(async () => {
    container = await startPostgresContainer();
    integration = await bootIntegrationApp(container);
    db = integration.app.get<Db>(DB);

    // Ensure the fixture user + employee rows exist by logging in once.
    // `loginAs` via `fixtureUser` seeds `employees` with joinDate=2024-01-01.
    // Re-seed to 2 years in the past so accrual is non-trivial and probation
    // is definitely over.
    const twoYearsAgo = new Date();
    twoYearsAgo.setUTCFullYear(twoYearsAgo.getUTCFullYear() - 2);
    const pastProbation = new Date();
    pastProbation.setUTCFullYear(pastProbation.getUTCFullYear() - 1);

    // fixtureUser creates the user+employee rows if absent.
    const employeeFixture = await fixtureUser(integration, 'employee');

    // Update join/probation dates on the seeded row.
    await db
      .update(employees)
      .set({ joinDate: twoYearsAgo, probationEndDate: pastProbation })
      .where(eq(employees.email, employeeFixture.email));

    // Resolve the employee UUID for direct DB checks later.
    const [empRow] = await db
      .select({ id: employees.id })
      .from(employees)
      .where(eq(employees.email, employeeFixture.email))
      .limit(1);
    if (!empRow) throw new Error('employee fixture row missing after seed');
    employeeId = empRow.id;

    // Warm the balance cache: GET /leave/balances so rows exist for the year.
    const employeeToken = await loginAs(integration, 'employee');
    await request(integration.app.getHttpServer())
      .get('/leave/balances')
      .set('Authorization', `Bearer ${employeeToken}`)
      .expect((res) => {
        if (res.status >= 500) throw new Error(`Warm-up GET /leave/balances failed: ${res.status}`);
      });
  }, 120_000);

  afterAll(async () => {
    if (integration) await shutdownIntegrationApp(integration);
    if (container) await stopPostgresContainer(container);
    resetAuthFixtureCache();
  });

  // ── Case R2-add ──────────────────────────────────────────────────────────────

  it('adds parental_extended specialQuota → /leave/balances reflects new type in same request cycle', async () => {
    const hrToken = await loginAs(integration, 'hr');

    const patchRes = await request(integration.app.getHttpServer())
      .patch('/admin/leave-policy/global')
      .set('Authorization', `Bearer ${hrToken}`)
      .send({ specialQuotas: { sick: 1, marriage: 3, parental_extended: 5 } });

    expect(patchRes.status).toBe(200);
    const patchBody = patchRes.body as PatchPolicyResponse;
    assertPatchSuccess(patchBody);
    expect(patchBody.syncedAt).toBeTruthy();
    expect(patchBody.syncedEmployees).toBeGreaterThanOrEqual(1);

    // Immediately read back the employee balances — no manual sync call.
    const employeeToken = await loginAs(integration, 'employee');
    const balancesRes = await request(integration.app.getHttpServer())
      .get('/leave/balances')
      .set('Authorization', `Bearer ${employeeToken}`);

    expect(balancesRes.status).toBe(200);
    const balancesBody = balancesRes.body as BalancesResponse;
    const parentalRow = balancesBody.balances.find((b) => b.id === 'parental_extended');
    expect(parentalRow).toBeDefined();
    expect(parentalRow?.total).toBe(5);
    expect(parentalRow?.used).toBe(0);
    expect(parentalRow?.balance).toBe(5);
  });

  // ── Case R1-soft-delete ──────────────────────────────────────────────────────

  it('removes parental_extended from specialQuotas → /leave/balances filters it out, DB row marked removed', async () => {
    const hrToken = await loginAs(integration, 'hr');

    // Drop parental_extended — only keep sick and marriage.
    const patchRes = await request(integration.app.getHttpServer())
      .patch('/admin/leave-policy/global')
      .set('Authorization', `Bearer ${hrToken}`)
      .send({ specialQuotas: { sick: 1, marriage: 3 } });

    expect(patchRes.status).toBe(200);
    assertPatchSuccess(patchRes.body as PatchPolicyResponse);

    // Employee sees no parental_extended row.
    const employeeToken = await loginAs(integration, 'employee');
    const balancesRes = await request(integration.app.getHttpServer())
      .get('/leave/balances')
      .set('Authorization', `Bearer ${employeeToken}`);

    expect(balancesRes.status).toBe(200);
    const balancesBody = balancesRes.body as BalancesResponse;
    const parentalRow = balancesBody.balances.find((b) => b.id === 'parental_extended');
    expect(parentalRow).toBeUndefined();

    // DB row still exists but has removed_from_policy_at set (audit preserved).
    const year = new Date().getUTCFullYear();
    const [dbRow] = await db
      .select({ removedFromPolicyAt: leaveBalances.removedFromPolicyAt })
      .from(leaveBalances)
      .where(
        and(
          eq(leaveBalances.employeeId, employeeId),
          eq(leaveBalances.year, year),
          eq(leaveBalances.leaveType, 'parental_extended'),
        ),
      )
      .limit(1);

    expect(dbRow).toBeDefined();
    expect(dbRow?.removedFromPolicyAt).not.toBeNull();
  });

  // ── Case R2-reappear ─────────────────────────────────────────────────────────

  it('re-adds a previously-removed specialQuota → row reappears with new quota, used count preserved', async () => {
    const year = new Date().getUTCFullYear();

    // Simulate prior leave usage by seeding an approved leave_request that
    // spans 2 weekdays. sumUsedSpecial reads from leave_requests, not from
    // the balance row's used column, so this is the only fixture that
    // survives a sync cycle. Pinning to the first Monday + Tuesday of the
    // year guarantees both are weekdays regardless of when the test runs.
    const monday = firstWeekdayOfYear(year, 1);
    const tuesday = new Date(monday);
    tuesday.setUTCDate(tuesday.getUTCDate() + 1);
    await db.insert(leaveRequests).values({
      employeeId,
      leaveType: 'parental_extended',
      startDate: monday,
      endDate: tuesday,
      dayPortion: 'full',
      startDayPortion: 'full',
      endDayPortion: 'full',
      status: 'approved',
    });

    // Re-add parental_extended at a new quota of 7.
    const hrToken = await loginAs(integration, 'hr');
    const patchRes = await request(integration.app.getHttpServer())
      .patch('/admin/leave-policy/global')
      .set('Authorization', `Bearer ${hrToken}`)
      .send({ specialQuotas: { sick: 1, marriage: 3, parental_extended: 7 } });

    expect(patchRes.status).toBe(200);
    assertPatchSuccess(patchRes.body as PatchPolicyResponse);

    // Employee sees the row again.
    const employeeToken = await loginAs(integration, 'employee');
    const balancesRes = await request(integration.app.getHttpServer())
      .get('/leave/balances')
      .set('Authorization', `Bearer ${employeeToken}`);

    expect(balancesRes.status).toBe(200);
    const balancesBody = balancesRes.body as BalancesResponse;
    const parentalRow = balancesBody.balances.find((b) => b.id === 'parental_extended');
    expect(parentalRow).toBeDefined();
    expect(parentalRow?.total).toBe(7); // new quota
    expect(parentalRow?.used).toBe(2); // preserved
    expect(parentalRow?.balance).toBe(5); // 7 - 2

    // DB: removed_from_policy_at cleared.
    const [dbRow] = await db
      .select({ removedFromPolicyAt: leaveBalances.removedFromPolicyAt })
      .from(leaveBalances)
      .where(
        and(
          eq(leaveBalances.employeeId, employeeId),
          eq(leaveBalances.year, year),
          eq(leaveBalances.leaveType, 'parental_extended'),
        ),
      )
      .limit(1);

    expect(dbRow).toBeDefined();
    expect(dbRow?.removedFromPolicyAt).toBeNull();
  });

  // ── Case slug-conflict ───────────────────────────────────────────────────────

  it('rejects specialQuotas.annual with 400 and a reserved-slug error message', async () => {
    const hrToken = await loginAs(integration, 'hr');

    const badPatchRes = await request(integration.app.getHttpServer())
      .patch('/admin/leave-policy/global')
      .set('Authorization', `Bearer ${hrToken}`)
      .send({ specialQuotas: { annual: 14 } });

    expect(badPatchRes.status).toBe(400);
    const bodyStr = JSON.stringify(badPatchRes.body);
    expect(bodyStr).toContain('annual');
    expect(bodyStr).toContain('reserved');

    // Sanity: a valid body still succeeds after the rejected one.
    const goodPatchRes = await request(integration.app.getHttpServer())
      .patch('/admin/leave-policy/global')
      .set('Authorization', `Bearer ${hrToken}`)
      .send({ specialQuotas: { sick: 1, marriage: 3 } });

    expect(goodPatchRes.status).toBe(200);
  });

  // ── Case soft-deleted-not-requestable ────────────────────────────────────────

  it('rejects POST /leave for a soft-deleted leave type with INSUFFICIENT_BALANCE', async () => {
    const year = new Date().getUTCFullYear();

    // Make sure parental_extended is in the soft-deleted state: PATCH a
    // body that omits it.
    const hrToken = await loginAs(integration, 'hr');
    const patchRes = await request(integration.app.getHttpServer())
      .patch('/admin/leave-policy/global')
      .set('Authorization', `Bearer ${hrToken}`)
      .send({ specialQuotas: { sick: 1, marriage: 3 } });
    expect(patchRes.status).toBe(200);

    // Sanity: the row exists in DB but is flagged soft-deleted.
    const [dbRow] = await db
      .select({ removedFromPolicyAt: leaveBalances.removedFromPolicyAt })
      .from(leaveBalances)
      .where(
        and(
          eq(leaveBalances.employeeId, employeeId),
          eq(leaveBalances.year, year),
          eq(leaveBalances.leaveType, 'parental_extended'),
        ),
      )
      .limit(1);
    expect(dbRow?.removedFromPolicyAt).not.toBeNull();

    // Pick the second-week Wed/Thu so it never collides with the Mon/Tue
    // leave_request seeded by the R2-reappear case.
    const wednesday = firstWeekdayOfYear(year, 3);
    wednesday.setUTCDate(wednesday.getUTCDate() + 7);
    const thursday = new Date(wednesday);
    thursday.setUTCDate(thursday.getUTCDate() + 1);

    const employeeToken = await loginAs(integration, 'employee');
    const submitRes = await request(integration.app.getHttpServer())
      .post('/leave')
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({
        leaveType: 'parental_extended',
        startDate: wednesday.toISOString().slice(0, 10),
        endDate: thursday.toISOString().slice(0, 10),
        dayPortion: 'full',
        startDayPortion: 'full',
        endDayPortion: 'full',
      });

    expect(submitRes.status).toBe(400);
    expect(submitRes.body.code).toBe('LEAVE_INSUFFICIENT_BALANCE');
  });

  // ── Case auth ────────────────────────────────────────────────────────────────

  it('non-HR employee cannot PATCH /admin/leave-policy/global and receives 403', async () => {
    const employeeToken = await loginAs(integration, 'employee');

    const patchRes = await request(integration.app.getHttpServer())
      .patch('/admin/leave-policy/global')
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({ specialQuotas: { sick: 99 } });

    expect(patchRes.status).toBe(403);
  });
});
