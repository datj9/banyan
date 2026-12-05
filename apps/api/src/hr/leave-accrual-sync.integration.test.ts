/**
 * Integration tests for LeaveAccrualSyncService: seedSpecialQuotas and
 * markRemovedSpecialQuotas behavior observed through syncAll().
 *
 * Both helpers are private methods — their contracts are asserted indirectly
 * via the public syncAll() API and direct DB reads. A pure-unit harness would
 * require injecting a Drizzle mock that mirrors the real query builder; the
 * cost exceeds the benefit here, so we use the integration rig instead
 * (consistent with the rest of this codebase's integration-test pattern).
 *
 * Each `it()` resets relevant DB state via direct inserts/updates so tests are
 * order-independent.
 *
 * Run: pnpm -F api test:integration -- leave-accrual-sync.integration
 */

import 'reflect-metadata';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { and, eq } from 'drizzle-orm';
import {
  startPostgresContainer,
  stopPostgresContainer,
  type ContainerHandle,
} from '@test/postgres-container';
import { bootIntegrationApp, shutdownIntegrationApp, type IntegrationApp } from '@test/app-factory';
import { fixtureUser, resetAuthFixtureCache } from '@test/auth';
import { DB, type Db } from '@/db/db.module';
import { employees, leaveBalances, leaveRequests } from '@/db/schema';
import {
  LeaveAccrualSyncService,
  type PolicySet,
  type PolicyRow,
} from '@/hr/leave-accrual-sync.service';

// First occurrence of `dayOfWeek` (0=Sun..6=Sat) in `year` as a UTC date.
function firstWeekdayOfYear(year: number, dayOfWeek: number): Date {
  const d = new Date(Date.UTC(year, 0, 1));
  while (d.getUTCDay() !== dayOfWeek) d.setUTCDate(d.getUTCDate() + 1);
  return d;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const BASE_POLICY: PolicyRow = {
  baseAnnualQuota: 14,
  accrualDay: 1,
  carryCap: 28,
  tenureMilestones: [],
  specialQuotas: {},
};

function makePolicySet(specialQuotas: Record<string, number>): PolicySet {
  return {
    global: { ...BASE_POLICY, specialQuotas },
    byCountry: new Map(),
  };
}

/** Direct DB lookup for a leave balance row. */
async function findBalanceRow(db: Db, employeeId: string, year: number, leaveType: string) {
  const [row] = await db
    .select()
    .from(leaveBalances)
    .where(
      and(
        eq(leaveBalances.employeeId, employeeId),
        eq(leaveBalances.year, year),
        eq(leaveBalances.leaveType, leaveType),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** Delete all leave_balances rows for a given employee+year so each test starts clean. */
async function clearBalances(db: Db, employeeId: string, year: number): Promise<void> {
  await db
    .delete(leaveBalances)
    .where(and(eq(leaveBalances.employeeId, employeeId), eq(leaveBalances.year, year)));
}

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('LeaveAccrualSyncService — seedSpecialQuotas and markRemovedSpecialQuotas (HR-20)', () => {
  let container: ContainerHandle;
  let integration: IntegrationApp;
  let db: Db;
  let syncService: LeaveAccrualSyncService;
  let employeeId: string;

  const YEAR = new Date().getUTCFullYear();
  const AS_OF = new Date(`${YEAR}-06-15T00:00:00Z`);

  beforeAll(async () => {
    container = await startPostgresContainer();
    integration = await bootIntegrationApp(container);
    db = integration.app.get<Db>(DB);
    syncService = integration.app.get(LeaveAccrualSyncService);

    // Seed the fixture employee with probation already ended so specialQuotas
    // are seeded (probation gating skips them).
    const twoYearsAgo = new Date();
    twoYearsAgo.setUTCFullYear(twoYearsAgo.getUTCFullYear() - 2);
    const oneYearAgo = new Date();
    oneYearAgo.setUTCFullYear(oneYearAgo.getUTCFullYear() - 1);

    const employeeFixture = await fixtureUser(integration, 'employee');
    await db
      .update(employees)
      .set({ joinDate: twoYearsAgo, probationEndDate: oneYearAgo })
      .where(eq(employees.email, employeeFixture.email));

    const [empRow] = await db
      .select({ id: employees.id })
      .from(employees)
      .where(eq(employees.email, employeeFixture.email))
      .limit(1);
    if (!empRow) throw new Error('employee fixture missing');
    employeeId = empRow.id;
  }, 120_000);

  afterAll(async () => {
    if (integration) await shutdownIntegrationApp(integration);
    if (container) await stopPostgresContainer(container);
    resetAuthFixtureCache();
  });

  // ── seedSpecialQuotas: add ───────────────────────────────────────────────────

  it('syncAll seeds a balance row for each active specialQuota slug with the correct quota', async () => {
    await clearBalances(db, employeeId, YEAR);

    const policies = makePolicySet({ sick: 1, marriage: 3 });
    await syncService.syncAll(AS_OF, policies);

    const sickRow = await findBalanceRow(db, employeeId, YEAR, 'sick');
    expect(sickRow).not.toBeNull();
    expect(Number(sickRow?.accrued)).toBe(1);
    expect(sickRow?.removedFromPolicyAt).toBeNull();

    const marriageRow = await findBalanceRow(db, employeeId, YEAR, 'marriage');
    expect(marriageRow).not.toBeNull();
    expect(Number(marriageRow?.accrued)).toBe(3);
    expect(marriageRow?.removedFromPolicyAt).toBeNull();
  });

  // ── markRemovedSpecialQuotas: soft-delete ────────────────────────────────────

  it('markRemovedSpecialQuotas marks rows whose leave_type is no longer in active specialQuotas', async () => {
    await clearBalances(db, employeeId, YEAR);

    // First sync seeds sick + marriage.
    await syncService.syncAll(AS_OF, makePolicySet({ sick: 1, marriage: 3 }));

    // Second sync with only sick — marriage should be soft-deleted.
    await syncService.syncAll(AS_OF, makePolicySet({ sick: 1 }));

    const marriageRow = await findBalanceRow(db, employeeId, YEAR, 'marriage');
    expect(marriageRow).not.toBeNull();
    expect(marriageRow?.removedFromPolicyAt).not.toBeNull();

    // sick is still active — should NOT be marked removed.
    const sickRow = await findBalanceRow(db, employeeId, YEAR, 'sick');
    expect(sickRow?.removedFromPolicyAt).toBeNull();
  });

  // ── markRemovedSpecialQuotas: does NOT mark annual ──────────────────────────

  it('markRemovedSpecialQuotas does NOT soft-delete the annual row even when annual is absent from specialQuotas', async () => {
    await clearBalances(db, employeeId, YEAR);

    // Sync with no special quotas — only annual row is seeded by syncOne.
    await syncService.syncAll(AS_OF, makePolicySet({}));

    const annualRow = await findBalanceRow(db, employeeId, YEAR, 'annual');
    expect(annualRow).not.toBeNull();
    // annual must never be marked removed regardless of specialQuotas content.
    expect(annualRow?.removedFromPolicyAt).toBeNull();
  });

  // ── markRemovedSpecialQuotas: idempotency ────────────────────────────────────

  it('markRemovedSpecialQuotas is idempotent — re-running does not overwrite an existing removedFromPolicyAt timestamp', async () => {
    await clearBalances(db, employeeId, YEAR);

    // Seed marriage then soft-delete it.
    await syncService.syncAll(AS_OF, makePolicySet({ sick: 1, marriage: 3 }));
    await syncService.syncAll(AS_OF, makePolicySet({ sick: 1 }));

    const firstRemoval = await findBalanceRow(db, employeeId, YEAR, 'marriage');
    const firstTimestamp = firstRemoval?.removedFromPolicyAt;
    expect(firstTimestamp).not.toBeNull();

    // Small sleep to ensure clock advances so a second write would differ.
    await new Promise((resolve) => setTimeout(resolve, 20));

    // Run again with same policy (marriage still absent).
    await syncService.syncAll(AS_OF, makePolicySet({ sick: 1 }));

    const secondRemoval = await findBalanceRow(db, employeeId, YEAR, 'marriage');
    // Timestamp must not have been overwritten — isNull guard in markRemovedSpecialQuotas.
    expect(secondRemoval?.removedFromPolicyAt?.getTime()).toBe(firstTimestamp?.getTime());
  });

  // ── seedSpecialQuotas: upsert clears removedFromPolicyAt on re-add ──────────

  it('seedSpecialQuotas upsert clears removedFromPolicyAt when a previously-removed slug is re-added', async () => {
    await clearBalances(db, employeeId, YEAR);

    // Seed then soft-delete marriage.
    await syncService.syncAll(AS_OF, makePolicySet({ marriage: 3 }));
    await syncService.syncAll(AS_OF, makePolicySet({}));

    const afterDelete = await findBalanceRow(db, employeeId, YEAR, 'marriage');
    expect(afterDelete?.removedFromPolicyAt).not.toBeNull();

    // Re-add with new quota.
    await syncService.syncAll(AS_OF, makePolicySet({ marriage: 5 }));

    const afterReAdd = await findBalanceRow(db, employeeId, YEAR, 'marriage');
    expect(afterReAdd).not.toBeNull();
    // Soft-delete flag cleared.
    expect(afterReAdd?.removedFromPolicyAt).toBeNull();
    // Quota refreshed to new value.
    expect(Number(afterReAdd?.accrued)).toBe(5);
  });

  // ── seedSpecialQuotas: used count preserved on re-add ───────────────────────

  it('seedSpecialQuotas preserves the used count when a removed slug is re-added', async () => {
    await clearBalances(db, employeeId, YEAR);
    // Wipe any prior leave_requests so this test starts from a known zero.
    await db
      .delete(leaveRequests)
      .where(
        and(
          eq(leaveRequests.employeeId, employeeId),
          eq(leaveRequests.leaveType, 'parental_extended'),
        ),
      );

    // Seed an approved leave_request spanning 2 weekdays (Mon-Tue of the
    // first week of the year) for parental_extended. sumUsedSpecial reads
    // from leave_requests, so this is the authoritative way to make
    // `used` come out as 2 after any sync cycle.
    const monday = firstWeekdayOfYear(YEAR, 1);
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

    // Seed parental_extended at quota 5 — sync recomputes used=2 from the
    // approved leave_request above.
    await syncService.syncAll(AS_OF, makePolicySet({ parental_extended: 5 }));

    // Soft-delete it.
    await syncService.syncAll(AS_OF, makePolicySet({}));

    // Re-add at quota 7.
    await syncService.syncAll(AS_OF, makePolicySet({ parental_extended: 7 }));

    const row = await findBalanceRow(db, employeeId, YEAR, 'parental_extended');
    expect(row).not.toBeNull();
    expect(Number(row?.accrued)).toBe(7); // new quota
    expect(Number(row?.used)).toBe(2); // preserved
    expect(row?.removedFromPolicyAt).toBeNull();
  });
});
