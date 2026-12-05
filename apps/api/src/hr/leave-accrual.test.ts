import { describe, it, expect } from 'vitest';
import {
  computeMonthsWorked,
  calculateYearsOfService,
  effectiveQuota,
  roundHalf,
  computeAccrued,
  computeCarryForward,
  hasAnyWorkingDay,
  requestedDays,
  toDateStr,
  utcDate,
  type AccrualPolicy,
  type TenureMilestone,
} from '@/hr/leave-accrual';

const MILESTONES: TenureMilestone[] = [
  { years: 5, bonus: 1 },
  { years: 10, bonus: 1 },
  { years: 15, bonus: 1 },
  { years: 20, bonus: 1 },
];

const POLICY: AccrualPolicy = {
  baseAnnualQuota: 14,
  tenureMilestones: MILESTONES,
  carryCap: 28,
};

describe('computeMonthsWorked', () => {
  it('returns 0 when end is before start', () => {
    expect(computeMonthsWorked(utcDate(2026, 5, 1), utcDate(2026, 4, 30))).toBe(0);
  });

  it('handles single-month windows as days/dim', () => {
    // Jan 1 → Jan 31 = 31/31 = 1.0
    expect(computeMonthsWorked(utcDate(2026, 0, 1), utcDate(2026, 0, 31))).toBeCloseTo(1.0, 5);
    // Mar 15 → Mar 31 = 17/31
    expect(computeMonthsWorked(utcDate(2026, 2, 15), utcDate(2026, 2, 31))).toBeCloseTo(17 / 31, 5);
  });

  it('handles multi-month windows with first/last fractions', () => {
    // Jan 1 (full) + Feb (full) + Mar 1-14 (14/31)
    const m = computeMonthsWorked(utcDate(2026, 0, 1), utcDate(2026, 2, 14));
    expect(m).toBeCloseTo(1 + 1 + 14 / 31, 5);
  });

  it('matches spec example: Jan 1 → Mar 14 2026', () => {
    // Spec: months_1 = 1 + 1 + 14/31 ≈ 2.4516
    const m = computeMonthsWorked(utcDate(2026, 0, 1), utcDate(2026, 2, 14));
    expect(m).toBeCloseTo(2.4516, 4);
  });

  it('matches spec example: Mar 15 → Dec 31 2026', () => {
    // Spec: months_2 = 17/31 + 9 ≈ 9.5484
    const m = computeMonthsWorked(utcDate(2026, 2, 15), utcDate(2026, 11, 31));
    expect(m).toBeCloseTo(9.5484, 4);
  });
});

describe('calculateYearsOfService', () => {
  it('rolls year over on anniversary', () => {
    // Joined Mar 15 2021, asof Mar 14 2026 → 4 years
    expect(calculateYearsOfService(utcDate(2021, 2, 15), utcDate(2026, 2, 14))).toBe(4);
    // Joined Mar 15 2021, asof Mar 15 2026 → 5 years
    expect(calculateYearsOfService(utcDate(2021, 2, 15), utcDate(2026, 2, 15))).toBe(5);
  });

  it('returns 0 if target precedes joining', () => {
    expect(calculateYearsOfService(utcDate(2026, 0, 1), utcDate(2025, 11, 31))).toBe(0);
  });
});

describe('effectiveQuota', () => {
  it('returns base quota before any milestone', () => {
    expect(effectiveQuota(14, 4, MILESTONES)).toBe(14);
  });

  it('adds +1 at 5 years', () => {
    expect(effectiveQuota(14, 5, MILESTONES)).toBe(15);
  });

  it('stacks milestones (5 + 10 + 15 + 20)', () => {
    expect(effectiveQuota(14, 21, MILESTONES)).toBe(18);
  });
});

describe('roundHalf', () => {
  it('snaps ≥0.5 fractional up to half', () => {
    expect(roundHalf(14.7957)).toBe(14.5);
    expect(roundHalf(14.5)).toBe(14.5);
    expect(roundHalf(14.5001)).toBe(14.5);
  });

  it('floors fractional <0.5', () => {
    expect(roundHalf(14.4)).toBe(14);
    expect(roundHalf(14.0)).toBe(14);
    expect(roundHalf(0.49)).toBe(0);
  });
});

describe('computeAccrued — spec worked example', () => {
  // Joined March 15 2021. As-of Dec 31 2026. Expected: 14.5 days.
  const joinDate = utcDate(2021, 2, 15);
  const asOfDate = utcDate(2026, 11, 31);

  it('matches spec result of 14.5 days', () => {
    const result = computeAccrued({ joinDate, asOfDate, policy: POLICY });
    expect(result.accrued).toBe(14.5);
    expect(result.yearsOfService).toBe(5);
    expect(result.effectiveQuota).toBe(15);
  });

  it('splits into pre/post-milestone segments', () => {
    const result = computeAccrued({ joinDate, asOfDate, policy: POLICY });
    expect(result.segments).toHaveLength(2);
    expect(result.segments[0]?.quota).toBe(14);
    expect(result.segments[1]?.quota).toBe(15);
  });
});

describe('computeAccrued — probation gating', () => {
  const joinDate = utcDate(2026, 0, 1);
  const policy = POLICY;

  it('returns 0 while still on probation', () => {
    const probationEndDate = utcDate(2026, 3, 1); // Apr 1
    const asOfDate = utcDate(2026, 1, 15); // Feb 15 — still on probation
    const r = computeAccrued({ joinDate, asOfDate, policy, probationEndDate });
    expect(r.accrued).toBe(0);
    expect(r.rationale).toBe('on_probation');
  });

  it('accrues only from probation_end_date forward (no back-credit)', () => {
    // Joined Jan 1, probation ends Apr 1. As of Dec 31:
    //   accrual window = Apr 1 → Dec 31 = 9.0 months
    //   raw = 9 × 14 / 12 = 10.5 → roundHalf(10.5) = 10.5
    const probationEndDate = utcDate(2026, 3, 1);
    const asOfDate = utcDate(2026, 11, 31);
    const r = computeAccrued({ joinDate, asOfDate, policy, probationEndDate });
    expect(r.accrued).toBe(10.5);
  });

  it('treats null probationEndDate as already-passed', () => {
    const asOfDate = utcDate(2026, 11, 31);
    const r = computeAccrued({ joinDate, asOfDate, policy, probationEndDate: null });
    // Full year, base quota → 14
    expect(r.accrued).toBe(14);
  });

  it('still computes tenure from joinDate (not probation end) — loyalty ≠ accrual', () => {
    // Joined 5 years ago. Probation just ended 1 month ago. Anniversary already
    // crossed → the 5-year bonus applies even though probation only just ended.
    const join = utcDate(2021, 2, 15);
    const probationEnd = utcDate(2026, 2, 14); // 1 day before anniversary
    const asOf = utcDate(2026, 11, 31);
    const r = computeAccrued({
      joinDate: join,
      asOfDate: asOf,
      policy,
      probationEndDate: probationEnd,
    });
    expect(r.effectiveQuota).toBe(15); // base 14 + 5y milestone
  });
});

describe('computeAccrued — separation', () => {
  const joinDate = utcDate(2024, 0, 1);
  const policy = POLICY;

  it('caps accrual at separation date', () => {
    // Separated June 30 2026. As of Dec 31: accrual stops at separation.
    //   window = Jan 1 → Jun 30 2026 = 6 months. Raw = 6 × 14 / 12 = 7. Round = 7.
    const r = computeAccrued({
      joinDate,
      asOfDate: utcDate(2026, 11, 31),
      policy,
      separationDate: utcDate(2026, 5, 30),
    });
    expect(r.accrued).toBe(7);
  });

  it('zero accrual when separation precedes year start', () => {
    const r = computeAccrued({
      joinDate,
      asOfDate: utcDate(2026, 11, 31),
      policy,
      separationDate: utcDate(2025, 11, 31),
    });
    expect(r.accrued).toBe(0);
    expect(r.rationale).toBe('separated_before_year');
  });
});

describe('computeAccrued — mid-year hire', () => {
  it('pro-rates for joiner mid-month', () => {
    // Joined July 17 2026, as of Dec 31:
    //   first_frac (Jul 17-31) = 15/31 ≈ 0.4839
    //   full months = (Aug, Sep, Oct, Nov) = 4
    //   last_frac (Dec 1-31) = 31/31 = 1.0
    //   total months = 0.4839 + 4 + 1 = 5.4839
    //   raw = 5.4839 × 14 / 12 = 6.3978 → round = 6.0
    const r = computeAccrued({
      joinDate: utcDate(2026, 6, 17),
      asOfDate: utcDate(2026, 11, 31),
      policy: POLICY,
    });
    expect(r.accrued).toBe(6);
  });
});

describe('computeAccrued — idempotency / self-healing', () => {
  it('produces identical result on repeated calls', () => {
    const args = {
      joinDate: utcDate(2021, 2, 15),
      asOfDate: utcDate(2026, 11, 31),
      policy: POLICY,
    };
    const a = computeAccrued(args);
    const b = computeAccrued(args);
    expect(a.accrued).toBe(b.accrued);
  });

  it('two as-of dates 1 month apart produce monotonically increasing accrual', () => {
    const join = utcDate(2024, 0, 1);
    const a = computeAccrued({ joinDate: join, asOfDate: utcDate(2026, 5, 15), policy: POLICY });
    const b = computeAccrued({ joinDate: join, asOfDate: utcDate(2026, 6, 15), policy: POLICY });
    expect(b.accrued).toBeGreaterThanOrEqual(a.accrued);
  });
});

describe('computeCarryForward', () => {
  it('caps total at carryCap', () => {
    // End-of-year balance 10 days, next year accrued 14 → cap 28.
    // Headroom = 28 - 14 = 14. Carry = min(10, 14) = 10.
    expect(computeCarryForward(10, 14, 28)).toBe(10);
  });

  it('truncates when carry would exceed cap', () => {
    // End-of-year 20, next year 15 → headroom 13. Carry = 13.
    expect(computeCarryForward(20, 15, 28)).toBe(13);
  });

  it('zero when end-of-year is non-positive', () => {
    expect(computeCarryForward(0, 14, 28)).toBe(0);
    expect(computeCarryForward(-5, 14, 28)).toBe(0);
  });

  it('zero when no headroom', () => {
    expect(computeCarryForward(10, 28, 28)).toBe(0);
    expect(computeCarryForward(10, 30, 28)).toBe(0);
  });
});

describe('toDateStr', () => {
  it('formats date as YYYY-MM-DD', () => {
    expect(toDateStr(utcDate(2026, 0, 1))).toBe('2026-01-01');
    expect(toDateStr(utcDate(2026, 11, 31))).toBe('2026-12-31');
    expect(toDateStr(utcDate(2026, 5, 7))).toBe('2026-06-07');
  });
});

describe('requestedDays', () => {
  it('first_half request always counts as 0.5', () => {
    expect(requestedDays(utcDate(2026, 5, 1), utcDate(2026, 5, 1), 'first_half')).toBe(0.5);
  });

  it('second_half request always counts as 0.5', () => {
    expect(requestedDays(utcDate(2026, 5, 1), utcDate(2026, 5, 1), 'second_half')).toBe(0.5);
  });

  it('counts weekdays for full-day requests', () => {
    expect(requestedDays(utcDate(2026, 5, 1), utcDate(2026, 5, 1), 'full')).toBe(1);
    expect(requestedDays(utcDate(2026, 5, 1), utcDate(2026, 5, 5), 'full')).toBe(5);
  });

  it('excludes weekends for full-day requests', () => {
    expect(requestedDays(utcDate(2026, 5, 1), utcDate(2026, 5, 7), 'full')).toBe(5);
  });
});

describe('requestedDays — holiday exclusion (HR-9)', () => {
  // June 1 2026 = Monday, June 7 = Sunday (5 weekdays Mon-Fri)

  it('holiday in middle of range is excluded', () => {
    const holidays = new Set(['2026-06-04']); // Thursday
    expect(requestedDays(utcDate(2026, 5, 1), utcDate(2026, 5, 5), 'full', 'full', holidays)).toBe(
      4,
    );
  });

  it('holiday on start boundary is excluded', () => {
    const holidays = new Set(['2026-06-01']); // Monday
    expect(requestedDays(utcDate(2026, 5, 1), utcDate(2026, 5, 5), 'full', 'full', holidays)).toBe(
      4,
    );
  });

  it('holiday on end boundary is excluded', () => {
    const holidays = new Set(['2026-06-05']); // Friday
    expect(requestedDays(utcDate(2026, 5, 1), utcDate(2026, 5, 5), 'full', 'full', holidays)).toBe(
      4,
    );
  });

  it('single-day holiday request returns 0.5 minimum', () => {
    const holidays = new Set(['2026-06-01']);
    expect(requestedDays(utcDate(2026, 5, 1), utcDate(2026, 5, 1), 'full', 'full', holidays)).toBe(
      0.5,
    );
  });

  it('first_half on holiday day still counts 0.5', () => {
    const holidays = new Set(['2026-06-01']);
    expect(
      requestedDays(utcDate(2026, 5, 1), utcDate(2026, 5, 1), 'first_half', 'full', holidays),
    ).toBe(0.5);
  });

  it('holiday + weekend both excluded', () => {
    const holidays = new Set(['2026-06-03']); // Wednesday
    expect(requestedDays(utcDate(2026, 5, 1), utcDate(2026, 5, 7), 'full', 'full', holidays)).toBe(
      4,
    );
  });

  it('combined boundary portions + holiday', () => {
    // start=first_half, end=second_half, Wed holiday → 0.5 + 1 + 0 + 1 + 0.5 = 3
    const holidays = new Set(['2026-06-03']);
    expect(
      requestedDays(
        utcDate(2026, 5, 1),
        utcDate(2026, 5, 5),
        'first_half',
        'second_half',
        holidays,
      ),
    ).toBe(3);
  });

  it('empty holiday set produces no exclusions (country isolation)', () => {
    const holidays = new Set<string>();
    expect(requestedDays(utcDate(2026, 5, 1), utcDate(2026, 5, 5), 'full', 'full', holidays)).toBe(
      5,
    );
  });
});

describe('requestedDays — half-day boundary on holiday (HR-9 review fix)', () => {
  // June 1 2026 = Monday (used as the holiday boundary start)
  // June 2 = Tue, June 3 = Wed, June 4 = Thu, June 5 = Fri

  it('first_half on start-day holiday in multi-day span still counts 0.5', () => {
    // start=Mon(holiday), end=Wed, startDayPortion=first_half
    // Mon(holiday, first_half)=0.5 + Tue=1 + Wed=1 = 2.5
    const holidays = new Set(['2026-06-01']); // Monday
    expect(
      requestedDays(utcDate(2026, 5, 1), utcDate(2026, 5, 3), 'first_half', 'full', holidays),
    ).toBe(2.5);
  });

  it('second_half on end-day holiday in multi-day span still counts 0.5', () => {
    // start=Mon, end=Fri(holiday), endDayPortion=second_half
    // Mon=1 + Tue=1 + Wed=1 + Thu=1 + Fri(holiday, second_half)=0.5 = 4.5
    const holidays = new Set(['2026-06-05']); // Friday
    expect(
      requestedDays(utcDate(2026, 5, 1), utcDate(2026, 5, 5), 'full', 'second_half', holidays),
    ).toBe(4.5);
  });

  it('single-day holiday with first_half counts 0.5', () => {
    // first_half on a holiday → 0.5 (half-portion always applies)
    const holidays = new Set(['2026-06-01']);
    expect(
      requestedDays(utcDate(2026, 5, 1), utcDate(2026, 5, 1), 'first_half', 'full', holidays),
    ).toBe(0.5);
  });

  it('single-day holiday with full returns 0.5 minimum', () => {
    // full on a holiday → 0 weekdays counted → Math.max(0.5, 0) = 0.5
    const holidays = new Set(['2026-06-01']);
    expect(requestedDays(utcDate(2026, 5, 1), utcDate(2026, 5, 1), 'full', 'full', holidays)).toBe(
      0.5,
    );
  });
});

describe('hasAnyWorkingDay', () => {
  it('returns true for a plain weekday range', () => {
    expect(hasAnyWorkingDay(utcDate(2026, 5, 1), utcDate(2026, 5, 5))).toBe(true);
  });

  it('returns false when the only day is a public holiday', () => {
    const holidays = new Set(['2026-06-01']);
    expect(hasAnyWorkingDay(utcDate(2026, 5, 1), utcDate(2026, 5, 1), holidays)).toBe(false);
  });

  it('returns false when every weekday in the range is a holiday', () => {
    const holidays = new Set([
      '2026-06-01',
      '2026-06-02',
      '2026-06-03',
      '2026-06-04',
      '2026-06-05',
    ]);
    expect(hasAnyWorkingDay(utcDate(2026, 5, 1), utcDate(2026, 5, 5), holidays)).toBe(false);
  });

  it('returns false for a weekend-only span', () => {
    expect(hasAnyWorkingDay(utcDate(2026, 5, 6), utcDate(2026, 5, 7))).toBe(false);
  });

  it('returns true when the range contains a non-holiday weekday alongside holidays', () => {
    const holidays = new Set(['2026-06-01']);
    expect(hasAnyWorkingDay(utcDate(2026, 5, 1), utcDate(2026, 5, 2), holidays)).toBe(true);
  });
});
