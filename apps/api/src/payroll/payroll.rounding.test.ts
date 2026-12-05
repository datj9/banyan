import { describe, it, expect } from 'vitest';
import { applyRounding } from '@/payroll/payroll.rounding';
import { ROUND_PRECISION_MIN, ROUND_PRECISION_MAX } from '@/payroll/payroll.types';

// ─── floor / ceil ───────────────────────────────────────────────────────────

describe('applyRounding: floor', () => {
  it('precision 0', () => {
    expect(applyRounding(4.9, 'floor', 0)).toBe(4);
    expect(applyRounding(-4.1, 'floor', 0)).toBe(-5);
  });

  it('precision 2', () => {
    expect(applyRounding(1.239, 'floor', 2)).toBe(1.23);
    expect(applyRounding(-1.231, 'floor', 2)).toBe(-1.24);
  });

  it('precision -3 (round down to whole thousands)', () => {
    expect(applyRounding(12_999, 'floor', -3)).toBe(12_000);
    expect(applyRounding(-12_001, 'floor', -3)).toBe(-13_000);
  });

  it('exact .5', () => {
    expect(applyRounding(2.5, 'floor', 0)).toBe(2);
    expect(applyRounding(-2.5, 'floor', 0)).toBe(-3);
  });
});

describe('applyRounding: ceil', () => {
  it('precision 0', () => {
    expect(applyRounding(4.1, 'ceil', 0)).toBe(5);
    expect(applyRounding(-4.9, 'ceil', 0)).toBe(-4);
  });

  it('precision 2', () => {
    expect(applyRounding(1.231, 'ceil', 2)).toBe(1.24);
    expect(applyRounding(-1.239, 'ceil', 2)).toBe(-1.23);
  });

  it('precision -3 (round up to whole thousands)', () => {
    expect(applyRounding(12_001, 'ceil', -3)).toBe(13_000);
    expect(applyRounding(-12_999, 'ceil', -3)).toBe(-12_000);
  });

  it('exact .5', () => {
    expect(applyRounding(2.5, 'ceil', 0)).toBe(3);
    expect(applyRounding(-2.5, 'ceil', 0)).toBe(-2);
  });
});

// ─── half_up: away from zero, explicitly not Math.round ────────────────────

describe('applyRounding: half_up', () => {
  it('precision 0', () => {
    expect(applyRounding(4.5, 'half_up', 0)).toBe(5);
    expect(applyRounding(4.4, 'half_up', 0)).toBe(4);
    expect(applyRounding(4.6, 'half_up', 0)).toBe(5);
  });

  it('precision 2', () => {
    expect(applyRounding(1.005, 'half_up', 2)).toBe(1.01);
    expect(applyRounding(1.004, 'half_up', 2)).toBe(1.0);
  });

  it('precision -3', () => {
    expect(applyRounding(12_500, 'half_up', -3)).toBe(13_000);
    expect(applyRounding(-12_500, 'half_up', -3)).toBe(-13_000);
  });

  it('negative exact .5 rounds away from zero — NOT Math.round behaviour', () => {
    // Math.round(-2.5) === -2 (half-toward-+infinity). half_up must give -3.
    expect(Math.round(-2.5)).toBe(-2);
    expect(applyRounding(-2.5, 'half_up', 0)).toBe(-3);
  });

  it('negative exact .5 at precision 2', () => {
    expect(applyRounding(-2.505, 'half_up', 2)).toBe(-2.51);
  });
});

// ─── half_even: banker's rounding ───────────────────────────────────────────

describe('applyRounding: half_even', () => {
  it('rounds .5 to the nearest even integer', () => {
    expect(applyRounding(2.5, 'half_even', 0)).toBe(2);
    expect(applyRounding(3.5, 'half_even', 0)).toBe(4);
  });

  it('negative .5 rounds to the nearest even integer, away from zero on ties toward even', () => {
    expect(applyRounding(-2.5, 'half_even', 0)).toBe(-2);
    expect(applyRounding(-3.5, 'half_even', 0)).toBe(-4);
  });

  it('non-.5 fractions round normally regardless of parity', () => {
    expect(applyRounding(2.6, 'half_even', 0)).toBe(3);
    expect(applyRounding(2.4, 'half_even', 0)).toBe(2);
  });

  it('precision 2', () => {
    expect(applyRounding(1.025, 'half_even', 2)).toBe(1.02);
    expect(applyRounding(1.035, 'half_even', 2)).toBe(1.04);
  });
});

// ─── C2: divergence from calculator's round2, not agreement ────────────────
// round2 is Math.round(n * 100) / 100 (payroll.calculator.ts:43-45): it is
// half-toward-+infinity, and 1.005 * 100 === 100.49999999999999 in float, so
// round2(1.005) === 1, not 1.01. `round` is specified independently via
// decimal-exponent shifting and must NOT reproduce either defect — assert the
// divergence, never agreement (plan §2.3).
describe('applyRounding diverges from round2 (C2 — do not assert agreement)', () => {
  function round2(n: number): number {
    return Math.round(n * 100) / 100;
  }

  it('1.005: round2 loses the value to float multiplication, round does not', () => {
    expect(round2(1.005)).toBe(1);
    expect(applyRounding(1.005, 'half_up', 2)).toBe(1.01);
  });

  it('-2.505: round2 is half-toward-+infinity, round is away-from-zero', () => {
    expect(round2(-2.505)).toBe(-2.5);
    expect(applyRounding(-2.505, 'half_up', 2)).toBe(-2.51);
  });
});

// ─── errors ─────────────────────────────────────────────────────────────────

// ─── N5: exponential notation, -0, float artefacts, safe-integer bound, ────
// ─── precision at both declared bounds ─────────────────────────────────────
describe('applyRounding: edge cases (N5)', () => {
  it('shiftExponent parses exponential-notation input correctly', () => {
    expect(applyRounding(1e-7, 'half_up', 6)).toBe(0);
    expect(applyRounding(1e21, 'half_up', 0)).toBe(1e21);
    expect(applyRounding(4.5e-7, 'half_up', 6)).toBe(0);
  });

  it('rounds negative zero to positive zero, never -0', () => {
    const result = applyRounding(-0, 'half_up', 2);
    expect(result).toBe(0);
    expect(Object.is(result, -0)).toBe(false);
  });

  it('fixes the 0.1 + 0.2 float artefact instead of reproducing it', () => {
    expect(applyRounding(0.1 + 0.2, 'half_up', 2)).toBe(0.3);
  });

  it('rounds the classic 2.675 float-precision case to 2.68', () => {
    expect(applyRounding(2.675, 'half_up', 2)).toBe(2.68);
  });

  it('is exact at Number.MAX_SAFE_INTEGER', () => {
    expect(applyRounding(Number.MAX_SAFE_INTEGER, 'half_up', 0)).toBe(Number.MAX_SAFE_INTEGER);
  });

  it('accepts precision at both declared bounds', () => {
    expect(applyRounding(1.0000005, 'half_up', ROUND_PRECISION_MAX)).toBe(1.000001);
    expect(applyRounding(1_500_001, 'half_up', ROUND_PRECISION_MIN)).toBe(2_000_000);
  });
});

describe('applyRounding: invalid input', () => {
  it('throws on non-finite value', () => {
    expect(() => applyRounding(Infinity, 'half_up', 2)).toThrow(/must be finite/);
    expect(() => applyRounding(-Infinity, 'floor', 0)).toThrow(/must be finite/);
    expect(() => applyRounding(NaN, 'ceil', 0)).toThrow(/must be finite/);
  });

  it('zero rounds to zero in every mode', () => {
    expect(applyRounding(0, 'half_up', 2)).toBe(0);
    expect(applyRounding(0, 'floor', -3)).toBe(0);
    expect(applyRounding(0, 'half_even', 0)).toBe(0);
  });
});
