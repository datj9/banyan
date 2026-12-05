import { describe, it, expect, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { ROUTE_KEY_METADATA } from '@/permissions/requires-route.decorator';
import { PermissionsService } from '@/permissions/permissions.service';
import type { AppRole } from '@/hr/roles.decorator';

interface AuthedUser {
  id: string;
  email: string;
  role: AppRole;
  extraRoles?: AppRole[];
}

function makeReflector(returnedKey: string | undefined) {
  const getAllAndOverride = vi.fn().mockReturnValue(returnedKey);
  const reflector = { getAllAndOverride } as unknown as Reflector;
  return { reflector, getAllAndOverride };
}

function makePermissionsService(allowedKeys: string[] | Partial<Record<AppRole, string[]>>) {
  const getRoutesForRole = vi.fn(
    (role: AppRole) =>
      new Set(Array.isArray(allowedKeys) ? allowedKeys : (allowedKeys[role] ?? [])),
  );
  const permissions = { getRoutesForRole } as unknown as PermissionsService;
  return { permissions, getRoutesForRole };
}

function makeCtx(user: AuthedUser | undefined) {
  const handler = vi.fn();
  const controllerClass = vi.fn();
  return {
    getHandler: () => handler,
    getClass: () => controllerClass,
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
  } as unknown as ExecutionContext;
}

describe('RoutePermissionGuard', () => {
  it('allows when no @RequiresRoute metadata is set', () => {
    const { reflector, getAllAndOverride } = makeReflector(undefined);
    const { permissions, getRoutesForRole } = makePermissionsService([]);
    const guard = new RoutePermissionGuard(reflector, permissions);
    const ctx = makeCtx({ id: '1', email: 'a@b.com', role: 'employee' });

    expect(guard.canActivate(ctx)).toBe(true);
    expect(getAllAndOverride).toHaveBeenCalledWith(ROUTE_KEY_METADATA, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    expect(getRoutesForRole).not.toHaveBeenCalled();
  });

  it('throws ForbiddenException when no user is on the request', () => {
    const { reflector } = makeReflector('admin.employees');
    const { permissions, getRoutesForRole } = makePermissionsService([]);
    const guard = new RoutePermissionGuard(reflector, permissions);
    const ctx = makeCtx(undefined);

    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
    expect(getRoutesForRole).not.toHaveBeenCalled();
  });

  it('always allows system_admin regardless of route key', () => {
    const { reflector } = makeReflector('admin.employees');
    const { permissions, getRoutesForRole } = makePermissionsService([]);
    const guard = new RoutePermissionGuard(reflector, permissions);
    const ctx = makeCtx({ id: '2', email: 'admin@test.com', role: 'system_admin' });

    expect(guard.canActivate(ctx)).toBe(true);
    expect(getRoutesForRole).not.toHaveBeenCalled();
  });

  it('allows when PermissionsService grants the required route key', () => {
    const { reflector } = makeReflector('admin.employees');
    const { permissions, getRoutesForRole } = makePermissionsService(['admin.employees', 'home']);
    const guard = new RoutePermissionGuard(reflector, permissions);
    const ctx = makeCtx({ id: '3', email: 'hr@test.com', role: 'hr' });

    expect(guard.canActivate(ctx)).toBe(true);
    expect(getRoutesForRole).toHaveBeenCalledWith('hr');
  });

  it('throws ForbiddenException when PermissionsService denies the required route key', () => {
    const { reflector } = makeReflector('admin.employees');
    const { permissions, getRoutesForRole } = makePermissionsService(['home']);
    const guard = new RoutePermissionGuard(reflector, permissions);
    const ctx = makeCtx({ id: '4', email: 'emp@test.com', role: 'employee' });

    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
    expect(getRoutesForRole).toHaveBeenCalledWith('employee');
  });

  it('reads metadata via ROUTE_KEY_METADATA on both handler and class', () => {
    const { reflector, getAllAndOverride } = makeReflector('approvals');
    const { permissions } = makePermissionsService(['approvals']);
    const guard = new RoutePermissionGuard(reflector, permissions);
    const ctx = makeCtx({ id: '5', email: 'm@test.com', role: 'manager' });

    guard.canActivate(ctx);

    expect(getAllAndOverride).toHaveBeenCalledWith(ROUTE_KEY_METADATA, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
  });

  // --- extra-roles (multi-role) tests ---

  it('allows when an extra role grants the required route key', () => {
    const { reflector } = makeReflector('interviewer.myInterviews');
    const { permissions, getRoutesForRole } = makePermissionsService({
      employee: ['home'],
      interviewer: ['interviewer.myInterviews'],
    });
    const guard = new RoutePermissionGuard(reflector, permissions);
    const ctx = makeCtx({
      id: '6',
      email: 'emp@test.com',
      role: 'employee',
      extraRoles: ['interviewer'],
    });

    expect(guard.canActivate(ctx)).toBe(true);
    expect(getRoutesForRole).toHaveBeenCalledWith('employee');
    expect(getRoutesForRole).toHaveBeenCalledWith('interviewer');
  });

  it('denies when neither primary nor extra roles grant the route', () => {
    const { reflector } = makeReflector('interviewer.myInterviews');
    const { permissions } = makePermissionsService({ employee: ['home'] });
    const guard = new RoutePermissionGuard(reflector, permissions);
    const ctx = makeCtx({
      id: '7',
      email: 'emp@test.com',
      role: 'employee',
      extraRoles: [],
    });

    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
  });

  it('short-circuits on system_admin in extraRoles without calling getRoutesForRole', () => {
    const { reflector } = makeReflector('admin.employees');
    const { permissions, getRoutesForRole } = makePermissionsService([]);
    const guard = new RoutePermissionGuard(reflector, permissions);
    const ctx = makeCtx({
      id: '8',
      email: 'emp@test.com',
      role: 'employee',
      extraRoles: ['system_admin'],
    });

    expect(guard.canActivate(ctx)).toBe(true);
    expect(getRoutesForRole).not.toHaveBeenCalled();
  });
});
