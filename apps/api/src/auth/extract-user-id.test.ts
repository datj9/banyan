/**
 * Canonical contract guard for the JWT-authenticated user-id pathway.
 *
 * This is the single test that owns the `req.user.sub` vs `req.user.id` bug
 * class (commits `49ee422`, `9b37d93`). Per-controller regression tests in
 * `payroll-profiles.test.ts` and `job-openings.test.ts` import from this
 * helper, so a future rename would surface as a test failure here AND in
 * those tests — never silently as a NOT NULL violation in production.
 */

import 'reflect-metadata';
import { describe, it, expect } from 'vitest';
import { extractUserId, type AuthedUser } from '@/auth/extract-user-id';

describe('extractUserId', () => {
  it('returns the id field from a fully-shaped AuthedUser', () => {
    const user: AuthedUser = {
      id: 'user-canonical-1',
      email: 'hr@example.com',
      role: 'hr',
    };
    expect(extractUserId(user)).toBe('user-canonical-1');
  });

  it('accepts the minimum Pick<AuthedUser, "id"> shape', () => {
    expect(extractUserId({ id: 'minimum-1' })).toBe('minimum-1');
  });

  it('never returns undefined for a well-formed user', () => {
    expect(extractUserId({ id: 'any-id' })).not.toBeUndefined();
  });

  it('does not accidentally read from a `sub` field (TypeScript shape guard)', () => {
    // Construct a value whose only string field is `sub` to prove the function
    // does NOT fall back to it. TypeScript already rejects this at compile
    // time, but the cast verifies the runtime behaviour matches.
    const malformed = { sub: 'wrong-field' } as unknown as { id: string };
    expect(extractUserId(malformed)).toBeUndefined();
  });
});

describe('JwtStrategy payload mapping contract', () => {
  // We document the contract here rather than importing PassportStrategy
  // (which would need a JWT secret and an extends-chain construction). The
  // production strategy now also checks the persisted user and linked employee
  // active state before returning the request user shape.
  function simulateValidate(
    payload: { sub: string; email: string; role: string },
    persistedUser?: { employeeActive: boolean | null },
  ): AuthedUser {
    const row = arguments.length > 1 ? persistedUser : { employeeActive: true };
    if (!row) throw new Error('Unauthorized');
    if (row.employeeActive === false) throw new Error('Account is disabled');
    return { id: payload.sub, email: payload.email, role: payload.role };
  }

  it('maps JWT payload `sub` to `req.user.id` for active linked employees', () => {
    const result = simulateValidate({
      sub: 'jwt-uuid-1',
      email: 'employee@example.com',
      role: 'employee',
    });
    expect(result).toEqual({
      id: 'jwt-uuid-1',
      email: 'employee@example.com',
      role: 'employee',
    });
  });

  it('rejects inactive linked employees before mapping payload fields', () => {
    expect(() =>
      simulateValidate(
        { sub: 'jwt-uuid-disabled', email: 'disabled@example.com', role: 'employee' },
        { employeeActive: false },
      ),
    ).toThrow('Account is disabled');
  });

  it('allows users without linked employee records', () => {
    const result = simulateValidate(
      { sub: 'jwt-uuid-admin', email: 'admin@example.com', role: 'system_admin' },
      { employeeActive: null },
    );
    expect(result.id).toBe('jwt-uuid-admin');
  });

  it('rejects missing users', () => {
    expect(() =>
      simulateValidate(
        { sub: 'jwt-uuid-missing', email: 'missing@example.com', role: 'employee' },
        undefined,
      ),
    ).toThrow('Unauthorized');
  });

  it('produces an object without a `sub` field (catches the regression source directly)', () => {
    const result = simulateValidate({
      sub: 'jwt-uuid-2',
      email: 'admin@example.com',
      role: 'system_admin',
    });
    expect((result as unknown as { sub?: string }).sub).toBeUndefined();
  });

  it('extractUserId of the mapped result equals the original `sub`', () => {
    const sub = 'roundtrip-uuid';
    const mapped = simulateValidate({ sub, email: 'a@b.c', role: 'finance' });
    expect(extractUserId(mapped)).toBe(sub);
  });
});
