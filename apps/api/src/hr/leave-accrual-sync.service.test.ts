/**
 * Unit tests for sumUsedLeaveDaysForYear — cross-year leave distribution.
 *
 * Run: pnpm -F api test -- leave-accrual-sync.service
 */

import { describe, it, expect } from 'vitest';
import { sumUsedLeaveDaysForYear, type UsedLeaveRequestRow } from '@/hr/leave-accrual-sync.service';
import { utcDate } from '@/hr/leave-accrual';

function row(start: Date, end: Date, portion: string = 'full'): UsedLeaveRequestRow {
  return {
    startDate: start,
    endDate: end,
    dayPortion: portion as 'full',
    startDayPortion: null,
    endDayPortion: null,
  };
}

describe('sumUsedLeaveDaysForYear — cross-year leave distribution (LT-000)', () => {
  it('contributes 0 when leave ends entirely before the target year', () => {
    // Dec 28-31 2025 (4 days, all in 2025) → 2026 should see 0
    const result = sumUsedLeaveDaysForYear(
      [row(utcDate(2025, 11, 28), utcDate(2025, 11, 31))],
      2026,
    );
    expect(result).toBe(0);
  });

  it('contributes 0 when leave starts entirely after the target year', () => {
    // Jan 5-9 2026 (Mon-Fri) → 2025 should see 0
    const result = sumUsedLeaveDaysForYear([row(utcDate(2026, 0, 5), utcDate(2026, 0, 9))], 2025);
    expect(result).toBe(0);
  });

  it('distributes a full cross-year leave across both years', () => {
    // Dec 28 2025 (Sun) → Jan 4 2026 (Sun):
    //   2025 portion: Mon 29, Tue 30, Wed 31 = 3 weekdays
    //   2026 portion: Thu 1, Fri 2 = 2 weekdays (Sat 3, Sun 4 are weekend)
    const crossYearRow = row(utcDate(2025, 11, 28), utcDate(2026, 0, 4));
    expect(sumUsedLeaveDaysForYear([crossYearRow], 2025)).toBe(3);
    expect(sumUsedLeaveDaysForYear([crossYearRow], 2026)).toBe(2);
  });

  it('handles a leave that spans three years', () => {
    // Dec 28 2025 (Sun) → Jan 2 2027 (Sat):
    //   2025: Mon 29, Tue 30, Wed 31 = 3
    //   2026: all weekdays Jan 1 – Dec 31 = 261
    //   2027: Jan 1 (Fri) = 1, Jan 2 (Sat) = weekend skip → 1
    const longRow = row(utcDate(2025, 11, 28), utcDate(2027, 0, 2));
    expect(sumUsedLeaveDaysForYear([longRow], 2025)).toBe(3);
    expect(sumUsedLeaveDaysForYear([longRow], 2026)).toBe(261);
    expect(sumUsedLeaveDaysForYear([longRow], 2027)).toBe(1);
  });

  it('applies start-day portion when the target year is the start year', () => {
    // Dec 31 2025 (Wed) → Jan 2 2026 (Fri):
    //   2025: first_half on Wed = 0.5
    //   2026: Thu 1, Fri 2 = 2
    const halfRow: UsedLeaveRequestRow = {
      startDate: utcDate(2025, 11, 31),
      endDate: utcDate(2026, 0, 2),
      dayPortion: 'full',
      startDayPortion: 'first_half',
      endDayPortion: null,
    };
    expect(sumUsedLeaveDaysForYear([halfRow], 2025)).toBe(0.5);
    expect(sumUsedLeaveDaysForYear([halfRow], 2026)).toBe(2);
  });

  it('applies end-day portion when the target year is the end year', () => {
    // Dec 29 2025 (Mon) → Jan 2 2026 (Fri):
    //   2025: Mon 29, Tue 30, Wed 31 = 3
    //   2026: Thu 1, Fri 2 (second_half on Fri) = 1.5
    const halfEndRow: UsedLeaveRequestRow = {
      startDate: utcDate(2025, 11, 29),
      endDate: utcDate(2026, 0, 2),
      dayPortion: 'full',
      startDayPortion: null,
      endDayPortion: 'second_half',
    };
    expect(sumUsedLeaveDaysForYear([halfEndRow], 2025)).toBe(3);
    expect(sumUsedLeaveDaysForYear([halfEndRow], 2026)).toBe(1.5);
  });

  it('excludes holidays from the correct year when counting cross-year leave', () => {
    // Dec 28 2025 (Sun) → Jan 4 2026 (Sun):
    //   2025 portion: Mon 29, Tue 30, Wed 31 = 3
    //   2026 portion: Thu 1 (holiday), Fri 2 = 1
    //   With Jan 1 2026 as a holiday, 2026 drops from 2 to 1.
    const holidays2026 = new Set(['2026-01-01']);
    const crossYearRow = row(utcDate(2025, 11, 28), utcDate(2026, 0, 4));
    expect(sumUsedLeaveDaysForYear([crossYearRow], 2025)).toBe(3);
    expect(sumUsedLeaveDaysForYear([crossYearRow], 2026, holidays2026)).toBe(1);
  });

  it('sums correctly when rows include same-year and cross-year leaves', () => {
    // Row A: Dec 28 2025 → Jan 4 2026 (3 per 2025, 2 per 2026)
    // Row B: Mar 1-5 2026 Mon-Fri (4 weekdays: Sun 1 skipped, Mon-Fri 2-5)
    // Row C: Dec 28-31 2026 Mon-Thu (4 weekdays)
    const rows: UsedLeaveRequestRow[] = [
      row(utcDate(2025, 11, 28), utcDate(2026, 0, 4)),
      row(utcDate(2026, 2, 1), utcDate(2026, 2, 5)),
      row(utcDate(2026, 11, 28), utcDate(2026, 11, 31)),
    ];
    // 2025: only the cross-year row contributes 3
    expect(sumUsedLeaveDaysForYear(rows, 2025)).toBe(3);
    // 2026: cross-year row 2 + Mar row 4 + Dec row 4 = 10
    expect(sumUsedLeaveDaysForYear(rows, 2026)).toBe(10);
  });

  it('returns 0 for an empty rows array', () => {
    expect(sumUsedLeaveDaysForYear([], 2026)).toBe(0);
  });

  it('skips a half-day whose entire portion falls outside the target year', () => {
    // Single-day first_half on Dec 31 2025 — when target year is 2026, the
    // effective range becomes Jan 1 2026 → Dec 31 2026 which starts after it
    // ends, so the row is skipped and contributes 0.
    const halfRow: UsedLeaveRequestRow = {
      startDate: utcDate(2025, 11, 31),
      endDate: utcDate(2025, 11, 31),
      dayPortion: 'full',
      startDayPortion: 'first_half',
      endDayPortion: null,
    };
    expect(sumUsedLeaveDaysForYear([halfRow], 2026)).toBe(0);
  });
});
