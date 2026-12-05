import { describe, it, expect } from 'vitest';
import { computeAvailableDays, mergeBalances } from '@/hr/leave.controller';

const balance = (accrued: number, used = 0, carriedIn = 0) => ({
  leaveType: 'annual',
  accrued: accrued.toFixed(1),
  used: used.toFixed(1),
  carriedIn: carriedIn.toFixed(1),
});

const override = (quotaOverride: number | null, adjustment: number | null = null) => ({
  leaveType: 'annual',
  quotaOverride: quotaOverride == null ? null : quotaOverride.toFixed(1),
  adjustment: adjustment == null ? null : adjustment.toFixed(1),
});

describe('computeAvailableDays', () => {
  it('returns accrued + carried - used when no override exists', () => {
    expect(computeAvailableDays(balance(8, 2, 1), undefined)).toBe(7);
  });

  it('returns 0 when neither balance nor override exists', () => {
    expect(computeAvailableDays(undefined, undefined)).toBe(0);
  });

  it('uses quotaOverride in place of accrued', () => {
    // admin set 20-day quota; partial-year accrued is only 8 — override wins
    expect(computeAvailableDays(balance(8, 0, 0), override(20))).toBe(20);
  });

  it('still applies carriedIn and used when quotaOverride is set', () => {
    expect(computeAvailableDays(balance(8, 3, 2), override(20))).toBe(19);
  });

  it('treats adjustment as an additive delta on top of accrued', () => {
    expect(computeAvailableDays(balance(8, 0, 0), override(null, 4))).toBe(12);
  });

  it('combines quotaOverride and adjustment', () => {
    expect(computeAvailableDays(balance(8, 1, 0), override(20, 2))).toBe(21);
  });

  it('honors negative adjustment', () => {
    expect(computeAvailableDays(balance(10, 0, 0), override(null, -3))).toBe(7);
  });

  it('returns override-only available when balance row is missing', () => {
    // admin set 14-day quota but cron has not yet seeded a leave_balances row
    expect(computeAvailableDays(undefined, override(14))).toBe(14);
  });
});

describe('mergeBalances', () => {
  it('exposes a leave type that exists only in overrides (no balance row)', () => {
    const result = mergeBalances([], [override(14)]);
    expect(result).toEqual([{ id: 'annual', total: 14, used: 0, balance: 14 }]);
  });

  it('clamps the displayed balance at 0 when override pushes available negative', () => {
    // adjustment of -10 against an 8-day accrual → -2 raw; clamps to 0 for display
    const view = mergeBalances([balance(8)], [override(null, -10)]);
    expect(view[0]!.balance).toBe(0);
  });

  it('adds used back into total so total - used = balance', () => {
    const [view] = mergeBalances([balance(10, 3, 0)], [override(20)]);
    expect(view).toEqual({ id: 'annual', total: 20, used: 3, balance: 17 });
  });
});
