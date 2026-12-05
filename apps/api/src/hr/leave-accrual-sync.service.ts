import { Injectable, Inject, Logger } from '@nestjs/common';
import { eq, and, isNull, not, inArray, between } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import {
  employees,
  leavePolicies,
  leaveBalances,
  leaveAccrualEvents,
  leaveRequests,
  publicHolidays,
} from '@/db/schema';
import {
  computeAccrued,
  computeCarryForward,
  requestedDays,
  toDateStr,
  type AccrualPolicy,
  type TenureMilestone,
  type DayPortion,
} from '@/hr/leave-accrual';

interface SpecialQuotas {
  [leaveType: string]: number;
}

export interface UsedLeaveRequestRow {
  startDate: Date;
  endDate: Date;
  dayPortion: string;
  startDayPortion: string | null;
  endDayPortion: string | null;
}

export function sumUsedLeaveDaysForYear(
  rows: UsedLeaveRequestRow[],
  year: number,
  holidays: ReadonlySet<string> = new Set(),
): number {
  let total = 0;
  for (const row of rows) {
    const startYear = row.startDate.getUTCFullYear();
    const endYear = row.endDate.getUTCFullYear();

    // Cross-year leave: Dec 28 2025 → Jan 4 2026 must contribute 2 days to
    // 2025 and 2 days to 2026, not 0 to either. We count the portion that
    // falls within `year` rather than filtering the whole row out by startYear.
    const effectiveStart: Date = startYear < year ? utcDate(year, 0, 1) : row.startDate;
    const effectiveEnd: Date = endYear > year ? utcDate(year, 11, 31) : row.endDate;

    // If the adjusted range is empty (e.g., a half-day whose portion falls
    // entirely outside this year), skip it.
    if (effectiveStart > effectiveEnd) continue;

    // Resolve portion: first-year portion for the left segment, last-year
    // portion for the right. When startYear === endYear we pass both in
    // their original roles; when they differ the start/end portions belong to
    // their respective years.
    const startPortion: DayPortion = (
      startYear === year ? (row.startDayPortion ?? row.dayPortion) : 'full'
    ) as DayPortion;
    const endPortion: DayPortion = (
      endYear === year ? (row.endDayPortion ?? 'full') : 'full'
    ) as DayPortion;

    total += requestedDays(effectiveStart, effectiveEnd, startPortion, endPortion, holidays);
  }
  return total;
}

function utcDate(year: number, monthIdx: number, day: number): Date {
  return new Date(Date.UTC(year, monthIdx, day));
}

export interface PolicyRow {
  baseAnnualQuota: number;
  accrualDay: number;
  carryCap: number;
  tenureMilestones: TenureMilestone[];
  specialQuotas: SpecialQuotas;
}

export interface PolicySet {
  global: PolicyRow;
  byCountry: Map<string, PolicyRow>;
}

@Injectable()
export class LeaveAccrualSyncService {
  private readonly logger = new Logger(LeaveAccrualSyncService.name);

  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * Load every leave policy (global fallback + per-country overrides). We
   * throw if the global row is missing — a wiped policies table should be
   * loud, since per-country rows alone wouldn't cover employees whose
   * country has no override.
   */
  async loadPolicies(): Promise<PolicySet> {
    const rows = await this.db.select().from(leavePolicies);
    let global: PolicyRow | null = null;
    const byCountry = new Map<string, PolicyRow>();
    for (const row of rows) {
      const parsed: PolicyRow = {
        baseAnnualQuota: Number(row.baseAnnualQuota),
        accrualDay: row.accrualDay,
        carryCap: Number(row.carryCap),
        tenureMilestones: parseTenureMilestones(row.tenureMilestones),
        specialQuotas: parseSpecialQuotas(row.specialQuotas),
      };
      if (row.scope === 'global') {
        global = parsed;
      } else if (row.scope === 'country' && row.countryCode) {
        byCountry.set(row.countryCode, parsed);
      }
    }
    if (!global) throw new Error('leave_policies global row missing — seed migration not run?');
    return { global, byCountry };
  }

  /**
   * Country-specific policy if one exists, otherwise the global fallback.
   * Employees whose country has no override transparently inherit global.
   */
  resolvePolicy(countryCode: string | null | undefined, all: PolicySet): PolicyRow {
    if (countryCode) {
      const hit = all.byCountry.get(countryCode);
      if (hit) return hit;
    }
    return all.global;
  }

  /**
   * Cron entry point. Fires daily; processes the slice of employees whose
   * resolved policy's accrualDay matches today. Different countries can run
   * on different days of the month. `forceAsOf` bypasses the day filter.
   */
  async runDaily(
    now: Date = new Date(),
    forceAsOf?: Date,
  ): Promise<{
    skipped: boolean;
    processed: number;
    errors: number;
    asOf: string;
  }> {
    const policies = await this.loadPolicies();
    const today = now.getUTCDate();
    const asOf = forceAsOf ?? now;
    const accrualDayMatches = (policy: PolicyRow) =>
      forceAsOf !== undefined ? true : policy.accrualDay === today;

    const result = await this.syncAll(asOf, policies, accrualDayMatches);

    if (result.processed === 0 && result.errors === 0 && forceAsOf === undefined) {
      this.logger.debug(`accrual sync skipped: today=${today}, no countries match`);
      return { skipped: true, processed: 0, errors: 0, asOf: asOf.toISOString().slice(0, 10) };
    }

    return { skipped: false, ...result, asOf: asOf.toISOString().slice(0, 10) };
  }

  /**
   * Compute and upsert balances for every active employee whose resolved
   * policy passes `shouldSync` (defaults to all). Idempotent on
   * (employee, period, kind=`sync`) — re-running the same period is a no-op
   * for the audit ledger but refreshes the snapshot.
   */
  async syncAll(
    asOf: Date,
    policies: PolicySet,
    shouldSync: (policy: PolicyRow) => boolean = () => true,
  ): Promise<{ processed: number; errors: number }> {
    const period = `${asOf.getUTCFullYear()}-${String(asOf.getUTCMonth() + 1).padStart(2, '0')}`;
    const year = asOf.getUTCFullYear();
    const asOfDateStr = asOf.toISOString().slice(0, 10);

    const allEmployees = await this.db
      .select({
        id: employees.id,
        joinDate: employees.joinDate,
        separationDate: employees.separationDate,
        probationEndDate: employees.probationEndDate,
        active: employees.active,
        countryCode: employees.countryCode,
      })
      .from(employees)
      .where(eq(employees.active, true));

    let processed = 0;
    let errors = 0;
    for (const emp of allEmployees) {
      const policy = this.resolvePolicy(emp.countryCode, policies);
      if (!shouldSync(policy)) continue;
      const accrualPolicy: AccrualPolicy = {
        baseAnnualQuota: policy.baseAnnualQuota,
        tenureMilestones: policy.tenureMilestones,
        carryCap: policy.carryCap,
      };
      try {
        await this.syncOne(
          emp,
          asOf,
          year,
          period,
          asOfDateStr,
          accrualPolicy,
          policy.specialQuotas,
        );
        processed++;
      } catch (err) {
        errors++;
        this.logger.error({ err, employeeId: emp.id }, 'leave accrual sync failed for employee');
      }
    }

    this.logger.log({
      event: 'leave_accrual_sync_done',
      processed,
      errors,
      period,
      asOf: asOfDateStr,
    });
    return { processed, errors };
  }

  private async syncOne(
    emp: {
      id: string;
      joinDate: Date;
      separationDate: Date | null;
      probationEndDate: Date | null;
      countryCode: string | null;
    },
    asOf: Date,
    year: number,
    period: string,
    asOfDateStr: string,
    policy: AccrualPolicy,
    specialQuotas: SpecialQuotas,
  ): Promise<void> {
    const result = computeAccrued({
      joinDate: emp.joinDate,
      asOfDate: asOf,
      policy,
      probationEndDate: emp.probationEndDate ?? null,
      separationDate: emp.separationDate ?? null,
    });

    const holidays = await this.loadHolidaySet(emp.countryCode, year);
    const usedThisYear = await this.sumUsedDays(emp.id, year, holidays);
    const carriedIn = await this.computePriorYearCarry(
      emp.id,
      year,
      policy.carryCap,
      result.accrued,
    );

    const existing = await this.db
      .select()
      .from(leaveBalances)
      .where(
        and(
          eq(leaveBalances.employeeId, emp.id),
          eq(leaveBalances.year, year),
          eq(leaveBalances.leaveType, 'annual'),
        ),
      )
      .limit(1);

    const accruedStr = result.accrued.toFixed(1);
    const usedStr = usedThisYear.toFixed(1);
    const carriedStr = carriedIn.toFixed(1);

    if (existing.length === 0) {
      await this.db.insert(leaveBalances).values({
        employeeId: emp.id,
        year,
        leaveType: 'annual',
        accrued: accruedStr,
        used: usedStr,
        carriedIn: carriedStr,
        syncedAsOf: asOfDateStr,
      });
    } else {
      await this.db
        .update(leaveBalances)
        .set({
          accrued: accruedStr,
          used: usedStr,
          carriedIn: carriedStr,
          syncedAsOf: asOfDateStr,
          syncedAt: new Date(),
        })
        .where(
          and(
            eq(leaveBalances.employeeId, emp.id),
            eq(leaveBalances.year, year),
            eq(leaveBalances.leaveType, 'annual'),
          ),
        );
    }

    // Idempotent: ON CONFLICT DO NOTHING so re-runs of the same period don't
    // duplicate audit rows. Drizzle exposes onConflictDoNothing.
    const priorAccrued = existing[0]?.accrued ? Number(existing[0].accrued) : 0;
    await this.db
      .insert(leaveAccrualEvents)
      .values({
        employeeId: emp.id,
        period,
        kind: 'sync',
        asOf: asOfDateStr,
        accruedTotal: accruedStr,
        delta: (result.accrued - priorAccrued).toFixed(1),
        details: {
          yearsOfService: result.yearsOfService,
          effectiveQuota: result.effectiveQuota,
          rationale: result.rationale,
          segments: result.segments.length,
        },
      })
      .onConflictDoNothing({
        target: [leaveAccrualEvents.employeeId, leaveAccrualEvents.period, leaveAccrualEvents.kind],
      });

    // Seed special-leave snapshots once per (year, leaveType). These don't
    // accrue — they're flat allocations gated only on probation-passed.
    const onProbation = result.rationale === 'on_probation';
    if (!onProbation) {
      await this.seedSpecialQuotas(emp.id, year, asOfDateStr, specialQuotas, holidays);
    }
    // AC2.1 — soft-delete any balance rows whose leave_type is no longer in
    // the policy's specialQuotas (and is not 'annual'). Runs unconditionally
    // so rows are marked even when the employee is on probation.
    const currentSlugs = new Set(Object.keys(specialQuotas));
    await this.markRemovedSpecialQuotas(emp.id, year, currentSlugs);
  }

  /**
   * Sum approved leave days for the employee in the given calendar year.
   * Half portions = 0.5; full counts weekdays. Cancelled/rejected = 0.
   */
  private async sumUsedDays(
    employeeId: string,
    year: number,
    holidays: ReadonlySet<string>,
  ): Promise<number> {
    const rows = await this.db
      .select({
        startDate: leaveRequests.startDate,
        endDate: leaveRequests.endDate,
        dayPortion: leaveRequests.dayPortion,
        startDayPortion: leaveRequests.startDayPortion,
        endDayPortion: leaveRequests.endDayPortion,
      })
      .from(leaveRequests)
      .where(
        and(
          eq(leaveRequests.employeeId, employeeId),
          eq(leaveRequests.leaveType, 'annual'),
          eq(leaveRequests.status, 'approved'),
        ),
      );

    return sumUsedLeaveDaysForYear(rows, year, holidays);
  }

  /**
   * Carry-forward from the previous year's snapshot, capped per policy.
   * If no prior snapshot exists, carry is 0.
   */
  private async computePriorYearCarry(
    employeeId: string,
    year: number,
    carryCap: number,
    currentYearAccrued: number,
  ): Promise<number> {
    const [prev] = await this.db
      .select({
        accrued: leaveBalances.accrued,
        used: leaveBalances.used,
        carriedIn: leaveBalances.carriedIn,
      })
      .from(leaveBalances)
      .where(
        and(
          eq(leaveBalances.employeeId, employeeId),
          eq(leaveBalances.year, year - 1),
          eq(leaveBalances.leaveType, 'annual'),
        ),
      )
      .limit(1);

    if (!prev) return 0;
    const available = Number(prev.accrued) + Number(prev.carriedIn) - Number(prev.used);
    return computeCarryForward(available, currentYearAccrued, carryCap);
  }

  private async seedSpecialQuotas(
    employeeId: string,
    year: number,
    asOfDateStr: string,
    specialQuotas: SpecialQuotas,
    holidays: ReadonlySet<string>,
  ): Promise<void> {
    for (const [leaveType, quota] of Object.entries(specialQuotas)) {
      const used = await this.sumUsedSpecial(employeeId, year, leaveType, holidays);
      await this.db
        .insert(leaveBalances)
        .values({
          employeeId,
          year,
          leaveType,
          accrued: quota.toFixed(1),
          used: used.toFixed(1),
          carriedIn: '0',
          syncedAsOf: asOfDateStr,
        })
        .onConflictDoUpdate({
          target: [leaveBalances.employeeId, leaveBalances.year, leaveBalances.leaveType],
          set: {
            accrued: quota.toFixed(1),
            used: used.toFixed(1),
            syncedAsOf: asOfDateStr,
            syncedAt: new Date(),
            // AC2.3 — re-adding a previously-removed slug clears the soft-delete flag
            removedFromPolicyAt: null,
          },
        });
    }
  }

  /**
   * AC2.1 — set removed_from_policy_at = now() on any leave_balances row
   * for this employee/year whose leave_type is no longer in currentSlugs
   * and is not 'annual'. Idempotent: already-removed rows are skipped via
   * the IS NULL guard so their timestamp is not overwritten.
   */
  private async markRemovedSpecialQuotas(
    employeeId: string,
    year: number,
    currentSlugs: Set<string>,
  ): Promise<void> {
    const activeSlugs = [...currentSlugs, 'annual'];
    await this.db
      .update(leaveBalances)
      .set({ removedFromPolicyAt: new Date() })
      .where(
        and(
          eq(leaveBalances.employeeId, employeeId),
          eq(leaveBalances.year, year),
          not(inArray(leaveBalances.leaveType, activeSlugs)),
          isNull(leaveBalances.removedFromPolicyAt),
        ),
      );
  }

  private async sumUsedSpecial(
    employeeId: string,
    year: number,
    leaveType: string,
    holidays: ReadonlySet<string>,
  ): Promise<number> {
    const rows = await this.db
      .select({
        startDate: leaveRequests.startDate,
        endDate: leaveRequests.endDate,
        dayPortion: leaveRequests.dayPortion,
        startDayPortion: leaveRequests.startDayPortion,
        endDayPortion: leaveRequests.endDayPortion,
      })
      .from(leaveRequests)
      .where(
        and(
          eq(leaveRequests.employeeId, employeeId),
          eq(leaveRequests.leaveType, leaveType),
          eq(leaveRequests.status, 'approved'),
        ),
      );
    return sumUsedLeaveDaysForYear(rows, year, holidays);
  }

  /**
   * Read public holidays for one country/calendar year directly. Inlined here
   * instead of injecting HolidaysService because LeaveAccrualSyncService lives
   * in CronModule and HrModule already depends on CronModule — introducing
   * the reverse dependency would create a cycle.
   */
  private async loadHolidaySet(
    countryCode: string | null | undefined,
    year: number,
  ): Promise<ReadonlySet<string>> {
    if (!countryCode) return new Set();
    const from = `${year}-01-01`;
    const to = `${year}-12-31`;
    const rows = await this.db
      .select({ date: publicHolidays.date })
      .from(publicHolidays)
      .where(
        and(eq(publicHolidays.countryCode, countryCode), between(publicHolidays.date, from, to)),
      );
    return new Set(rows.filter((r) => r.date !== null).map((r) => toDateStr(new Date(r.date))));
  }
}

// Drizzle returns jsonb as `unknown` — narrow at the boundary. Bad shapes
// throw rather than silently fall through, since the policy is authoritative.
function parseTenureMilestones(raw: unknown): TenureMilestone[] {
  if (!Array.isArray(raw)) {
    throw new Error('leave_policies.tenure_milestones must be an array');
  }
  return raw.map((m, i) => {
    if (typeof m !== 'object' || m === null) {
      throw new Error(`tenure_milestones[${i}] must be an object`);
    }
    const obj = m as Record<string, unknown>;
    if (typeof obj['years'] !== 'number' || typeof obj['bonus'] !== 'number') {
      throw new Error(`tenure_milestones[${i}] needs numeric {years, bonus}`);
    }
    return { years: obj['years'], bonus: obj['bonus'] };
  });
}

function parseSpecialQuotas(raw: unknown): SpecialQuotas {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('leave_policies.special_quotas must be an object');
  }
  const out: SpecialQuotas = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'number') out[k] = v;
    else throw new Error(`special_quotas.${k} must be a number`);
  }
  return out;
}
