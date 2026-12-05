/**
 * Unit tests for resolveEmailCollision — the decision that drives whether a
 * Create Login Account request creates a fresh user, adopts an orphaned user,
 * or rejects with a 409.
 */
import { describe, it, expect } from 'vitest';
import { resolveEmailCollision } from './create-account.logic';

describe('resolveEmailCollision', () => {
  it('returns create when no user owns the email', () => {
    const plan = resolveEmailCollision(undefined);
    expect(plan).toEqual({ kind: 'create' });
  });

  it('returns adopt when the email belongs to an orphaned user (employeeId null)', () => {
    const plan = resolveEmailCollision({ id: 'user-orphan-1', employeeId: null });
    expect(plan).toEqual({ kind: 'adopt', userId: 'user-orphan-1' });
  });

  it('returns conflict when the email belongs to a user linked to another employee', () => {
    const plan = resolveEmailCollision({ id: 'user-other', employeeId: 'emp-other' });
    expect(plan).toEqual({ kind: 'conflict' });
  });
});
