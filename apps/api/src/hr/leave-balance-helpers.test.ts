import { describe, it, expect } from 'vitest';
import { computeLeaveUsedDelta } from '@/hr/leave-balance-helpers';

const start = new Date('2026-05-04T00:00:00.000Z');
const end = new Date('2026-05-08T00:00:00.000Z'); // 5 calendar days inclusive

describe('computeLeaveUsedDelta', () => {
  it('returns +days when transitioning from pending to approved (full)', () => {
    expect(computeLeaveUsedDelta('pending', 'approved', start, end, 'full')).toBe(5);
  });

  it('returns -days when transitioning from approved to cancelled (full)', () => {
    expect(computeLeaveUsedDelta('approved', 'cancelled', start, end, 'full')).toBe(-5);
  });

  it('returns -days when transitioning from approved to rejected (full)', () => {
    expect(computeLeaveUsedDelta('approved', 'rejected', start, end, 'full')).toBe(-5);
  });

  it('returns 0 for pending → cancelled (never approved)', () => {
    expect(computeLeaveUsedDelta('pending', 'cancelled', start, end, 'full')).toBe(0);
  });

  it('returns 0 for pending → rejected (never approved)', () => {
    expect(computeLeaveUsedDelta('pending', 'rejected', start, end, 'full')).toBe(0);
  });

  it('returns 0 when status does not change', () => {
    expect(computeLeaveUsedDelta('approved', 'approved', start, end, 'full')).toBe(0);
    expect(computeLeaveUsedDelta('pending', 'pending', start, end, 'full')).toBe(0);
  });

  it('uses 0.5 days for first_half leave', () => {
    expect(computeLeaveUsedDelta('pending', 'approved', start, start, 'first_half')).toBe(0.5);
    expect(computeLeaveUsedDelta('approved', 'cancelled', start, start, 'first_half')).toBe(-0.5);
  });

  it('uses 0.5 days for second_half leave', () => {
    expect(computeLeaveUsedDelta('pending', 'approved', start, start, 'second_half')).toBe(0.5);
    expect(computeLeaveUsedDelta('approved', 'cancelled', start, start, 'second_half')).toBe(-0.5);
  });

  it('handles single-day full-day leave', () => {
    expect(computeLeaveUsedDelta('pending', 'approved', start, start, 'full')).toBe(1);
  });
});
