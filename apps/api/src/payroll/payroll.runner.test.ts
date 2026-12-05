// Tests for PayrollRunner. Pure-helper tests run without any DB dependency;
// integration tests use a minimal mock object for the DB injectable.

import { describe, it, expect } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { fromAny } from '@total-typescript/shoehorn';
import {
  validateCanCalculate,
  validateCanRelease,
  validateCanPost,
  buildRunTotals,
  periodLastDay,
  defaultDatesForPeriod,
  businessDaysBetween,
  applyAdjustmentsToTotals,
  PayrollRunner,
} from '@/payroll/payroll.runner';
import type { ResolvedPayslip } from '@/payroll/payroll.calculator';
import type { Db } from '@/db/db.module';
import { LocalCryptoProvider } from '@/crypto/local-crypto.provider';

// ─── Status guards ────────────────────────────────────────────────────────────

describe('validateCanCalculate', () => {
  it('does not throw for draft status', () => {
    expect(() => validateCanCalculate('draft')).not.toThrow();
  });

  it('throws BadRequestException for calculated', () => {
    expect(() => validateCanCalculate('calculated')).toThrow(BadRequestException);
  });

  it('throws BadRequestException for released', () => {
    expect(() => validateCanCalculate('released')).toThrow(BadRequestException);
  });

  it('throws BadRequestException for posted', () => {
    expect(() => validateCanCalculate('posted')).toThrow(BadRequestException);
  });
});

describe('validateCanRelease', () => {
  it('does not throw for calculated status', () => {
    expect(() => validateCanRelease('calculated')).not.toThrow();
  });

  it('throws for draft status', () => {
    expect(() => validateCanRelease('draft')).toThrow(BadRequestException);
  });

  it('throws for released status', () => {
    expect(() => validateCanRelease('released')).toThrow(BadRequestException);
  });
});

describe('validateCanPost', () => {
  it('does not throw for released status', () => {
    expect(() => validateCanPost('released')).not.toThrow();
  });

  it('throws for draft status', () => {
    expect(() => validateCanPost('draft')).toThrow(BadRequestException);
  });

  it('throws for calculated status', () => {
    expect(() => validateCanPost('calculated')).toThrow(BadRequestException);
  });
});

// ─── buildRunTotals ───────────────────────────────────────────────────────────

function makePayslip(grossEarnings: number, netPay: number): ResolvedPayslip {
  return {
    lines: [],
    totals: {
      grossEarnings,
      totalDeductions: grossEarnings - netPay,
      totalEmployerCost: 0,
      netPay,
    },
  };
}

describe('buildRunTotals', () => {
  it('returns zeros for empty array', () => {
    expect(buildRunTotals([])).toEqual({ totalGross: 0, totalNet: 0 });
  });

  it('sums gross and net across multiple payslips', () => {
    const results = [makePayslip(10_000_000, 9_000_000), makePayslip(25_000_000, 22_784_404)];
    const { totalGross, totalNet } = buildRunTotals(results);
    expect(totalGross).toBe(35_000_000);
    expect(totalNet).toBe(31_784_404);
  });
});

// ─── periodLastDay ────────────────────────────────────────────────────────────

describe('periodLastDay', () => {
  it('returns last day for January', () => expect(periodLastDay('2024-01')).toBe('2024-01-31'));
  it('returns last day for February (leap year)', () =>
    expect(periodLastDay('2024-02')).toBe('2024-02-29'));
  it('returns last day for April', () => expect(periodLastDay('2024-04')).toBe('2024-04-30'));
  it('returns last day for December', () => expect(periodLastDay('2024-12')).toBe('2024-12-31'));
});

// ─── defaultDatesForPeriod ────────────────────────────────────────────────────

describe('defaultDatesForPeriod', () => {
  it('produces 1st-and-last calendar day window', () => {
    expect(defaultDatesForPeriod('2026-04')).toEqual({
      startDate: '2026-04-01',
      endDate: '2026-04-30',
    });
  });
  it('handles February in a leap year', () => {
    expect(defaultDatesForPeriod('2024-02')).toEqual({
      startDate: '2024-02-01',
      endDate: '2024-02-29',
    });
  });
});

// ─── businessDaysBetween ──────────────────────────────────────────────────────

describe('businessDaysBetween', () => {
  it('counts a Mon–Fri as 5 business days', () => {
    // 2026-04-06 = Monday … 2026-04-10 = Friday
    expect(businessDaysBetween('2026-04-06', '2026-04-10')).toBe(5);
  });
  it('skips weekends', () => {
    // Sat 2026-04-04 + Sun 2026-04-05 → 0
    expect(businessDaysBetween('2026-04-04', '2026-04-05')).toBe(0);
  });
  it('counts weekdays only across a full April 2026 (30 days, Wed start)', () => {
    // April 2026: Wed 1 → Thu 30. 22 weekdays.
    expect(businessDaysBetween('2026-04-01', '2026-04-30')).toBe(22);
  });
  it('returns 0 when end < start', () => {
    expect(businessDaysBetween('2026-04-10', '2026-04-01')).toBe(0);
  });
  it('returns 1 when start === end and is a weekday', () => {
    expect(businessDaysBetween('2026-04-08', '2026-04-08')).toBe(1); // Wed
  });
  it('returns 0 when start === end and is a weekend', () => {
    expect(businessDaysBetween('2026-04-05', '2026-04-05')).toBe(0); // Sun
  });
});

// ─── applyAdjustmentsToTotals ─────────────────────────────────────────────────

describe('applyAdjustmentsToTotals', () => {
  const base = {
    grossEarnings: 10_000_000,
    totalDeductions: 1_500_000,
    totalEmployerCost: 800_000,
  };

  it('returns formula totals unchanged when no adjustments', () => {
    expect(applyAdjustmentsToTotals(base, [])).toEqual({
      grossEarnings: 10_000_000,
      totalDeductions: 1_500_000,
      totalEmployerCost: 800_000,
      netPay: 8_500_000,
    });
  });

  it('adds earnings to gross and net', () => {
    const out = applyAdjustmentsToTotals(base, [{ kind: 'earning', amount: 2_000_000 }]);
    expect(out.grossEarnings).toBe(12_000_000);
    expect(out.netPay).toBe(10_500_000);
  });

  it('adds deductions to total deductions and reduces net', () => {
    const out = applyAdjustmentsToTotals(base, [{ kind: 'deduction', amount: 500_000 }]);
    expect(out.totalDeductions).toBe(2_000_000);
    expect(out.netPay).toBe(8_000_000);
  });

  it('does not mutate employerCost', () => {
    const out = applyAdjustmentsToTotals(base, [
      { kind: 'earning', amount: 1_000_000 },
      { kind: 'deduction', amount: 250_000 },
    ]);
    expect(out.totalEmployerCost).toBe(800_000);
    expect(out.netPay).toBe(8_500_000 + 1_000_000 - 250_000);
  });

  it('rounds to 2 decimals', () => {
    const out = applyAdjustmentsToTotals(
      { grossEarnings: 100.001, totalDeductions: 0, totalEmployerCost: 0 },
      [{ kind: 'earning', amount: 0.005 }],
    );
    expect(out.grossEarnings).toBe(100.01); // 100.006 → 100.01
  });
});

// ─── PayrollRunner mock-DB integration tests ──────────────────────────────────

/** Minimal fluent query builder mock that returns a fixed resolved value. */
function selectReturning<T>(rows: T[]) {
  const builder = {
    from: () => builder,
    where: () => builder,
    limit: () => Promise.resolve(rows),
    orderBy: () => builder,
    leftJoin: () => builder,
    innerJoin: () => builder,
    then: (resolve: (v: T[]) => void) => resolve(rows),
  };
  return () => builder;
}

describe('PayrollRunner.createDraft — idempotency', () => {
  it('returns the existing payRunId when a run already exists for (country, period)', async () => {
    const existingId = 'run-abc-123';
    const mockDb = { select: selectReturning([{ id: existingId }]) };
    const runner = new PayrollRunner(fromAny<Db>(mockDb), new LocalCryptoProvider());

    const result = await runner.createDraft({
      countryCode: 'ID',
      period: '2024-03',
      createdBy: 'user-1',
    });
    expect(result.payRunId).toBe(existingId);
  });
});

describe('PayrollRunner.calculate — status guard', () => {
  it('throws BadRequestException when run is not in draft status', async () => {
    const mockDb = {
      select: selectReturning([
        {
          id: 'run-1',
          status: 'calculated',
          countryCode: 'ID',
          period: '2024-03',
        },
      ]),
    };
    const runner = new PayrollRunner(fromAny<Db>(mockDb), new LocalCryptoProvider());
    await expect(runner.calculate('run-1')).rejects.toThrow(BadRequestException);
  });
});
