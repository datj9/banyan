import { describe, it, expect, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles, ROLES_KEY } from '@/hr/roles.decorator';
import type { AppRole } from '@/hr/roles.decorator';

interface AuthedUser {
  id: string;
  email: string;
  role: AppRole;
  extraRoles?: AppRole[];
}

function makeReflector(required: AppRole[] | undefined) {
  const reflector = new Reflector();
  vi.spyOn(reflector, 'getAllAndOverride').mockReturnValue(required);
  return reflector;
}

function makeCtx(user: AuthedUser | undefined) {
  return {
    getHandler: () => vi.fn(),
    getClass: () => vi.fn(),
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

describe('RolesGuard — effective roles (primary + extraRoles)', () => {
  it('passes through when no @Roles metadata is set', () => {
    const guard = new RolesGuard(makeReflector(undefined));
    expect(guard.canActivate(makeCtx({ id: 'u1', email: 'e@x', role: 'employee' }))).toBe(true);
  });

  it('throws when there is no user on the request', () => {
    const guard = new RolesGuard(makeReflector(['interviewer']));
    expect(() => guard.canActivate(makeCtx(undefined))).toThrow(ForbiddenException);
  });

  it('allows when the primary role matches required', () => {
    const guard = new RolesGuard(makeReflector(['interviewer']));
    expect(guard.canActivate(makeCtx({ id: 'u1', email: 'i@x', role: 'interviewer' }))).toBe(true);
  });

  it('allows an employee with extra interviewer role to hit an interviewer-only route', () => {
    const guard = new RolesGuard(makeReflector(['interviewer']));
    expect(
      guard.canActivate(
        makeCtx({ id: 'u1', email: 'e@x', role: 'employee', extraRoles: ['interviewer'] }),
      ),
    ).toBe(true);
  });

  it('denies an employee with no interviewer extra role on an interviewer-only route', () => {
    const guard = new RolesGuard(makeReflector(['interviewer']));
    expect(() =>
      guard.canActivate(makeCtx({ id: 'u1', email: 'e@x', role: 'employee', extraRoles: [] })),
    ).toThrow(ForbiddenException);
  });

  it('treats missing extraRoles array the same as empty', () => {
    const guard = new RolesGuard(makeReflector(['interviewer']));
    expect(() => guard.canActivate(makeCtx({ id: 'u1', email: 'e@x', role: 'employee' }))).toThrow(
      ForbiddenException,
    );
  });

  it('allows when any single required role is in the effective set', () => {
    const guard = new RolesGuard(makeReflector(['hr', 'system_admin']));
    expect(
      guard.canActivate(makeCtx({ id: 'u1', email: 'm@x', role: 'manager', extraRoles: ['hr'] })),
    ).toBe(true);
  });

  // The decorator export is exercised here to keep the symbol referenced
  // (and to catch any accidental rename in roles.decorator).
  it('exposes the Roles decorator factory', () => {
    expect(typeof Roles).toBe('function');
    expect(typeof ROLES_KEY).toBe('string');
  });
});
