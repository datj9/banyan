// Stateless continuous-accrual formula. No dependence on prior state — given
// (joinDate, asOfDate, policy, probationEndDate, separationDate) the output
// is fully determined. This means missed cron runs auto-heal on the next run.
//
// All math is done with native Date arithmetic in UTC to avoid TZ drift; we
// only ever care about calendar days, not wall-clock times.

import type { DayPortion } from '@hr/shared';

export interface TenureMilestone {
  years: number;
  bonus: number;
}

export interface AccrualPolicy {
  baseAnnualQuota: number;
  tenureMilestones: TenureMilestone[];
  carryCap: number;
}

export interface AccrualInputs {
  joinDate: Date;
  asOfDate: Date;
  policy: AccrualPolicy;
  probationEndDate?: Date | null;
  separationDate?: Date | null;
}

export interface AccrualResult {
  accrued: number;
  yearsOfService: number;
  effectiveQuota: number;
  segments: AccrualSegment[];
  rationale: string;
}

export interface AccrualSegment {
  start: Date;
  end: Date;
  monthsWorked: number;
  quota: number;
  rawAccrual: number;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function utcDate(year: number, monthIdx: number, day: number): Date {
  return new Date(Date.UTC(year, monthIdx, day));
}

function startOfDay(d: Date): Date {
  return utcDate(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

function daysInMonth(year: number, monthIdx: number): number {
  return new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
}

function diffDays(a: Date, b: Date): number {
  return Math.round((a.getTime() - b.getTime()) / MS_PER_DAY);
}

/**
 * Decimal months between `start` and `end` inclusive on both ends.
 * Example: Jan 1 → Jan 31 = 1.0; Jan 15 → Feb 14 ≈ 1.0; Mar 15 → Mar 31 = 17/31.
 */
export function computeMonthsWorked(start: Date, end: Date): number {
  const s = startOfDay(start);
  const e = startOfDay(end);
  if (e < s) return 0;

  if (s.getUTCFullYear() === e.getUTCFullYear() && s.getUTCMonth() === e.getUTCMonth()) {
    const dim = daysInMonth(s.getUTCFullYear(), s.getUTCMonth());
    const days = diffDays(e, s) + 1;
    return days / dim;
  }

  const startDim = daysInMonth(s.getUTCFullYear(), s.getUTCMonth());
  const firstFrac = (startDim - s.getUTCDate() + 1) / startDim;

  const endDim = daysInMonth(e.getUTCFullYear(), e.getUTCMonth());
  const lastFrac = e.getUTCDate() / endDim;

  const fullMonths =
    (e.getUTCFullYear() - s.getUTCFullYear()) * 12 + (e.getUTCMonth() - s.getUTCMonth()) - 1;

  return firstFrac + fullMonths + lastFrac;
}

/**
 * Whole years of service as of `target`. Anniversary is the (month, day) of
 * `joining`. Years roll over the day the anniversary lands, not before.
 */
export function calculateYearsOfService(joining: Date, target: Date): number {
  const j = startOfDay(joining);
  const t = startOfDay(target);
  let years = t.getUTCFullYear() - j.getUTCFullYear();
  const beforeAnniv =
    t.getUTCMonth() < j.getUTCMonth() ||
    (t.getUTCMonth() === j.getUTCMonth() && t.getUTCDate() < j.getUTCDate());
  if (beforeAnniv) years -= 1;
  return Math.max(0, years);
}

/**
 * Sum of base + every milestone bonus the employee has crossed by `years`.
 * Milestones are permanent — once earned, they stay.
 */
export function effectiveQuota(
  baseQuota: number,
  years: number,
  milestones: TenureMilestone[],
): number {
  const earned = milestones.filter((m) => years >= m.years).reduce((sum, m) => sum + m.bonus, 0);
  return baseQuota + earned;
}

/**
 * Half-day rounding: ≥0.5 fractional part snaps up to .5; otherwise floor.
 * 14.7957 → 14.5, 14.4 → 14.0, 14.0 → 14.0, 14.5001 → 14.5.
 */
export function roundHalf(x: number): number {
  const floor = Math.floor(x);
  return x - floor >= 0.5 ? floor + 0.5 : floor;
}

/**
 * Find the date of the *next-not-yet-applied* milestone in [start, end].
 * Returns null if no milestone is crossed inside that window. Used to split
 * the year into pre/post-bonus segments so the new quota only applies from
 * the anniversary date forward (spec section 4 — mid-year tenure milestone).
 */
export function findMilestoneInWindow(
  joinDate: Date,
  windowStart: Date,
  windowEnd: Date,
  milestones: TenureMilestone[],
): { date: Date; yearsAtMilestone: number } | null {
  const sortedMilestones = [...milestones].sort((a, b) => a.years - b.years);
  for (const m of sortedMilestones) {
    const milestoneDate = utcDate(
      joinDate.getUTCFullYear() + m.years,
      joinDate.getUTCMonth(),
      joinDate.getUTCDate(),
    );
    if (milestoneDate > windowStart && milestoneDate <= windowEnd) {
      return { date: milestoneDate, yearsAtMilestone: m.years };
    }
  }
  return null;
}

/**
 * Compute total accrued annual leave from accrualStart to asOfDate. Splits
 * the window at any tenure milestone falling inside it so each segment uses
 * the quota that applied during that segment.
 */
function accrueOverWindow(
  joinDate: Date,
  accrualStart: Date,
  asOfDate: Date,
  policy: AccrualPolicy,
): { rawTotal: number; segments: AccrualSegment[] } {
  if (asOfDate <= accrualStart) {
    return { rawTotal: 0, segments: [] };
  }

  const yearsAtStart = calculateYearsOfService(joinDate, accrualStart);
  const milestone = findMilestoneInWindow(
    joinDate,
    accrualStart,
    asOfDate,
    policy.tenureMilestones,
  );

  if (!milestone) {
    const quota = effectiveQuota(policy.baseAnnualQuota, yearsAtStart, policy.tenureMilestones);
    const monthsWorked = computeMonthsWorked(accrualStart, asOfDate);
    const rawAccrual = (monthsWorked * quota) / 12;
    return {
      rawTotal: rawAccrual,
      segments: [{ start: accrualStart, end: asOfDate, monthsWorked, quota, rawAccrual }],
    };
  }

  // Two-segment split: [accrualStart, milestone-1day] @ old quota, then
  // [milestone, asOfDate] @ new quota.
  const oldQuota = effectiveQuota(policy.baseAnnualQuota, yearsAtStart, policy.tenureMilestones);
  const newQuota = effectiveQuota(
    policy.baseAnnualQuota,
    milestone.yearsAtMilestone,
    policy.tenureMilestones,
  );

  const seg1End = utcDate(
    milestone.date.getUTCFullYear(),
    milestone.date.getUTCMonth(),
    milestone.date.getUTCDate() - 1,
  );
  const months1 = computeMonthsWorked(accrualStart, seg1End);
  const raw1 = (months1 * oldQuota) / 12;

  const months2 = computeMonthsWorked(milestone.date, asOfDate);
  const raw2 = (months2 * newQuota) / 12;

  return {
    rawTotal: raw1 + raw2,
    segments: [
      {
        start: accrualStart,
        end: seg1End,
        monthsWorked: months1,
        quota: oldQuota,
        rawAccrual: raw1,
      },
      {
        start: milestone.date,
        end: asOfDate,
        monthsWorked: months2,
        quota: newQuota,
        rawAccrual: raw2,
      },
    ],
  };
}

/**
 * Top-level entry point. Returns annual leave accrued in the *as-of year*,
 * with all gating applied: probation suppresses earlier accrual, separation
 * caps later accrual.
 *
 * For balance display, callers should add `carriedIn` from leave_balances
 * and subtract `used` to get the available figure.
 */
export function computeAccrued(input: AccrualInputs): AccrualResult {
  const { joinDate, asOfDate, policy, probationEndDate, separationDate } = input;

  const yearStart = utcDate(asOfDate.getUTCFullYear(), 0, 1);
  const yearEnd = utcDate(asOfDate.getUTCFullYear(), 11, 31);

  // Effective accrual start: max of (year start, join date, probation end).
  // Probation gates accrual entirely — strict per company policy.
  let accrualStart = yearStart > joinDate ? yearStart : joinDate;
  if (probationEndDate && probationEndDate > accrualStart) {
    accrualStart = probationEndDate;
  }

  // Effective end: min of (asOfDate, separationDate, year end).
  let effectiveEnd = asOfDate < yearEnd ? asOfDate : yearEnd;
  if (separationDate && separationDate < effectiveEnd) {
    effectiveEnd = separationDate;
  }

  // Probation hasn't ended yet — zero accrual.
  if (probationEndDate && probationEndDate > effectiveEnd) {
    return zeroResult(joinDate, asOfDate, policy, 'on_probation');
  }
  // Already separated before the year started.
  if (separationDate && separationDate < accrualStart) {
    return zeroResult(joinDate, asOfDate, policy, 'separated_before_year');
  }
  // Hasn't joined yet.
  if (accrualStart > effectiveEnd) {
    return zeroResult(joinDate, asOfDate, policy, 'window_empty');
  }

  const { rawTotal, segments } = accrueOverWindow(joinDate, accrualStart, effectiveEnd, policy);
  const yearsOfService = calculateYearsOfService(joinDate, asOfDate);
  const finalEffectiveQuota = effectiveQuota(
    policy.baseAnnualQuota,
    yearsOfService,
    policy.tenureMilestones,
  );

  return {
    accrued: roundHalf(rawTotal),
    yearsOfService,
    effectiveQuota: finalEffectiveQuota,
    segments,
    rationale: 'accrued',
  };
}

function zeroResult(
  joinDate: Date,
  asOfDate: Date,
  policy: AccrualPolicy,
  reason: string,
): AccrualResult {
  const years = calculateYearsOfService(joinDate, asOfDate);
  return {
    accrued: 0,
    yearsOfService: years,
    effectiveQuota: effectiveQuota(policy.baseAnnualQuota, years, policy.tenureMilestones),
    segments: [],
    rationale: reason,
  };
}

/**
 * Carry-forward at year close. End-of-year `available` rolls into the next
 * year's `carriedIn`, capped so total (carry + accrual) cannot exceed the
 * policy carry cap.
 */
export function computeCarryForward(
  endOfYearAvailable: number,
  nextYearAccrued: number,
  carryCap: number,
): number {
  if (endOfYearAvailable <= 0) return 0;
  const headroom = Math.max(0, carryCap - nextYearAccrued);
  return Math.min(endOfYearAvailable, headroom);
}

/**
 * The three valid values for the day_portion column on leave_requests.
 * 'first_half' and 'second_half' both consume 0.5 days; 'full' counts weekdays.
 */
export type { DayPortion } from '@hr/shared';

/**
 * Tuple of all valid DayPortion values. Used by the DTO validator (@IsIn) and
 * any other boundary checks so the source of truth is a single definition.
 */
export const DAY_PORTIONS = ['full', 'first_half', 'second_half'] as const satisfies DayPortion[];

export function isWeekend(date: Date): boolean {
  const day = date.getUTCDay();
  return day === 0 || day === 6;
}

/**
 * Format a UTC Date as YYYY-MM-DD. Used for holiday set lookups.
 */
export function toDateStr(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Convert a leave request to consumed days. A half portion (first_half or
 * second_half) always equals 0.5; 'full' counts weekdays in the date span,
 * excluding any dates present in the optional `holidays` set.
 *
 * @param holidays - YYYY-MM-DD strings of public holidays to skip. Defaults
 *   to an empty set (backward-compatible with all existing callers).
 */
export function requestedDays(
  start: Date,
  end: Date,
  startDayPortion: DayPortion,
  endDayPortion: DayPortion = 'full',
  holidays: ReadonlySet<string> = new Set(),
): number {
  const startDay = startOfDay(start);
  const endDay = startOfDay(end);
  const dayCount = diffDays(endDay, startDay) + 1;
  let weekdays = 0;

  for (let dayOffset = 0; dayOffset < dayCount; dayOffset += 1) {
    // Clone startDay each iteration — setUTCDate overflow is non-wrapping
    // (Jan 28 + 8 = Feb 5), so mutating the same object would advance the cursor
    // on every iteration after the first overflow.
    const date = new Date(startDay);
    date.setUTCDate(startDay.getUTCDate() + dayOffset);
    if (isWeekend(date)) continue;

    // Half-portion boundaries always consume exactly 0.5, even on holidays.
    // Only skip full days that fall on holidays.
    const isStartDay = dayOffset === 0;
    const isEndDay = dayOffset === dayCount - 1;
    if (isStartDay && startDayPortion !== 'full') {
      weekdays += 0.5;
    } else if (isEndDay && endDayPortion !== 'full') {
      weekdays += 0.5;
    } else if (holidays.has(toDateStr(date))) {
      // full-day slot that is a holiday — skip
    } else {
      weekdays += 1;
    }
  }

  return Math.max(0.5, weekdays);
}

/**
 * Returns true when the inclusive date span contains at least one weekday
 * that is not in the provided holiday set. Used to reject leave requests
 * whose entire range falls on weekends and/or public holidays.
 */
export function hasAnyWorkingDay(
  start: Date,
  end: Date,
  holidays: ReadonlySet<string> = new Set(),
): boolean {
  const startDay = startOfDay(start);
  const endDay = startOfDay(end);
  const dayCount = diffDays(endDay, startDay) + 1;
  for (let dayOffset = 0; dayOffset < dayCount; dayOffset += 1) {
    // Clone startDay each iteration — setUTCDate overflow is non-wrapping
    // (Jan 28 + 8 = Feb 5), so mutating the same object would advance the cursor
    // on every iteration after the first overflow.
    const date = new Date(startDay);
    date.setUTCDate(startDay.getUTCDate() + dayOffset);
    if (isWeekend(date)) continue;
    if (holidays.has(toDateStr(date))) continue;
    return true;
  }
  return false;
}
