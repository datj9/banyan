/**
 * Client-side leave helpers that mirror the API's leave-accrual logic.
 * Pure functions — no I/O, safe to import from any component.
 */

import type { DayPortion } from '@hr/shared';
export type { DayPortion };

export const DAY_PORTIONS = ['full', 'first_half', 'second_half'] as const satisfies DayPortion[];
export const MULTI_DAY_START_PORTIONS = ['full', 'second_half'] as const satisfies DayPortion[];
export const MULTI_DAY_END_PORTIONS = ['full', 'first_half'] as const satisfies DayPortion[];

function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function isWeekend(date: Date): boolean {
  const day = date.getUTCDay();
  return day === 0 || day === 6;
}

function toDateStr(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Convert a leave request to consumed days.
 * Mirrors requestedDays() in apps/api/src/hr/leave-accrual.ts.
 * - first_half or second_half → 0.5
 * - full → weekdays in the date span (minimum 0.5), minus any public holidays
 *
 * @param holidays - YYYY-MM-DD strings of public holidays to skip. Defaults
 *   to an empty set (backward-compatible with all existing callers).
 */
export function requestedDays(
  startDate: string,
  endDate: string,
  startDayPortion: DayPortion,
  endDayPortion: DayPortion = 'full',
  holidays: ReadonlySet<string> = new Set(),
): number {
  const start = startOfUtcDay(new Date(startDate));
  const end = startOfUtcDay(new Date(endDate));
  const millisecondsPerDay = 24 * 60 * 60 * 1000;
  const dayCount = Math.round((end.getTime() - start.getTime()) / millisecondsPerDay) + 1;
  let weekdays = 0;

  for (let dayOffset = 0; dayOffset < dayCount; dayOffset += 1) {
    const date = new Date(start);
    date.setUTCDate(start.getUTCDate() + dayOffset);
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
