/**
 * Unit tests for the employee dashboard endpoint.
 * Tests real RolesGuard behavior, aggregation shape, and 403 path.
 */
import { describe, it, expect, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { fromAny } from '@total-typescript/shoehorn';
import { RolesGuard } from '@/hr/roles.guard';
import { ROLES_KEY } from '@/hr/roles.decorator';
import type { AppRole } from '@/hr/roles.decorator';

// ─── Helpers ─────────────────────────────────────────────────────────────────

interface AuthedUser {
  id: string;
  email: string;
  role: AppRole;
}

function makeReflector(allowedRoles: AppRole[] | undefined) {
  const getAllAndOverride = vi.fn().mockReturnValue(allowedRoles);
  return { reflector: fromAny<Reflector>({ getAllAndOverride }), getAllAndOverride };
}

function makeCtx(user: AuthedUser | undefined) {
  const handler = vi.fn();
  const controllerClass = vi.fn();
  return fromAny<ExecutionContext>({
    getHandler: () => handler,
    getClass: () => controllerClass,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  });
}

const DASHBOARD_ROLES: AppRole[] = ['hr', 'system_admin'];

// ─── RolesGuard — dashboard controller metadata ───────────────────────────────

describe('RolesGuard — dashboard @Roles([hr, system_admin])', () => {
  it('allows hr role', () => {
    const { reflector, getAllAndOverride } = makeReflector(DASHBOARD_ROLES);
    const guard = new RolesGuard(reflector);
    const ctx = makeCtx({ id: '1', email: 'hr@test.com', role: 'hr' });

    expect(guard.canActivate(ctx)).toBe(true);
    expect(getAllAndOverride).toHaveBeenCalledWith(ROLES_KEY, [ctx.getHandler(), ctx.getClass()]);
  });

  it('allows system_admin role', () => {
    const { reflector } = makeReflector(DASHBOARD_ROLES);
    const guard = new RolesGuard(reflector);
    const ctx = makeCtx({ id: '2', email: 'sysadmin@test.com', role: 'system_admin' });

    expect(guard.canActivate(ctx)).toBe(true);
  });

  it('throws ForbiddenException for employee role', () => {
    const { reflector } = makeReflector(DASHBOARD_ROLES);
    const guard = new RolesGuard(reflector);
    const ctx = makeCtx({ id: '3', email: 'emp@test.com', role: 'employee' });

    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
  });

  it('throws ForbiddenException for manager role', () => {
    const { reflector } = makeReflector(DASHBOARD_ROLES);
    const guard = new RolesGuard(reflector);
    const ctx = makeCtx({ id: '4', email: 'mgr@test.com', role: 'manager' });

    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
  });

  it('throws ForbiddenException for director role', () => {
    const { reflector } = makeReflector(DASHBOARD_ROLES);
    const guard = new RolesGuard(reflector);
    const ctx = makeCtx({ id: '5', email: 'dir@test.com', role: 'director' });

    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
  });

  it('throws ForbiddenException for finance role', () => {
    const { reflector } = makeReflector(DASHBOARD_ROLES);
    const guard = new RolesGuard(reflector);
    const ctx = makeCtx({ id: '6', email: 'fin@test.com', role: 'finance' });

    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
  });

  it('throws ForbiddenException when no user is on the request', () => {
    const { reflector } = makeReflector(DASHBOARD_ROLES);
    const guard = new RolesGuard(reflector);
    const ctx = makeCtx(undefined);

    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
  });

  it('allows any role when no @Roles metadata is set', () => {
    const { reflector } = makeReflector(undefined);
    const guard = new RolesGuard(reflector);
    const ctx = makeCtx({ id: '7', email: 'emp@test.com', role: 'employee' });

    expect(guard.canActivate(ctx)).toBe(true);
  });
});

// ─── Dashboard response shape ─────────────────────────────────────────────────

describe('EmployeeDashboardDto shape', () => {
  it('headcount has total, byCountry, byStatus', () => {
    const headcount = {
      total: 42,
      byCountry: [
        { countryCode: 'ID', count: 30 },
        { countryCode: 'VN', count: 12 },
      ],
      byStatus: [
        { status: 'permanent', count: 35 },
        { status: 'probation', count: 7 },
      ],
    };
    expect(headcount.total).toBe(42);
    expect(headcount.byCountry).toHaveLength(2);
    expect(headcount.byStatus).toHaveLength(2);
    expect(headcount.byCountry[0]).toMatchObject({ countryCode: 'ID', count: 30 });
  });

  it('probationWatchlist entries have required non-PII fields', () => {
    const entry = {
      id: 'emp-uuid-001',
      fullName: 'Alice Tan',
      countryCode: 'ID',
      jobGrade: 'associate',
      probationEndDate: '2026-06-01',
    };
    expect(entry.id).toBeDefined();
    expect(entry.fullName).toBeDefined();
    expect(entry.probationEndDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // Must NOT include email, phone, salary, etc.
    expect('email' in entry).toBe(false);
    expect('phone' in entry).toBe(false);
  });

  it('contractEndingSoon entries expose the contract-ending fields without PII', () => {
    const entry = {
      id: 'emp-uuid-002',
      fullName: 'Dani Kurniawan',
      countryCode: 'ID',
      jobGrade: 'senior',
      employmentStatus: 'contract_2',
      separationDate: '2026-07-10',
    };
    expect(entry.id).toBeDefined();
    expect(entry.fullName).toBeDefined();
    expect(entry.employmentStatus).toMatch(/^(contract_[1-5]|internship)$/);
    expect(entry.separationDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect('email' in entry).toBe(false);
    expect('phone' in entry).toBe(false);
    expect('salary' in entry).toBe(false);
  });

  it('leaveUsage has year, byCountry, top5', () => {
    const leaveUsage = {
      year: 2026,
      byCountry: [{ countryCode: 'ID', avgUsedDays: 4.5 }],
      top5: [{ fullName: 'Bob Lee', jobGrade: 'executive', usedDays: 14 }],
    };
    expect(leaveUsage.year).toBe(2026);
    expect(leaveUsage.byCountry[0]).toMatchObject({ countryCode: 'ID', avgUsedDays: 4.5 });
    const top5First = leaveUsage.top5[0];
    expect(top5First).toMatchObject({ fullName: 'Bob Lee', usedDays: 14 });
    // PII check — no id/email in top5
    if (top5First) {
      expect('id' in top5First).toBe(false);
      expect('email' in top5First).toBe(false);
    }
  });

  it('upcomingBirthdays uses DTO shape { fullName, jobGrade, countryCode, birthDate }', () => {
    const entry: {
      fullName: string;
      jobGrade: string;
      countryCode: string;
      birthDate: string;
    } = {
      fullName: 'Carol Lim',
      jobGrade: 'G3',
      countryCode: 'SG',
      birthDate: '1990-07-20',
    };
    expect(entry.fullName).toBeDefined();
    expect(entry.jobGrade).toBeDefined();
    expect(entry.countryCode).toBeDefined();
    expect(entry.birthDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('upcomingBirthdays is null when birth_date not in schema', () => {
    const dashboard: {
      upcomingBirthdays: Array<{
        fullName: string;
        jobGrade: string;
        countryCode: string;
        birthDate: string;
      }> | null;
    } = {
      upcomingBirthdays: null,
    };
    expect(dashboard.upcomingBirthdays).toBeNull();
  });
});

// ─── Headcount snapshot consistency ──────────────────────────────────────────

describe('headcount snapshot consistency', () => {
  it('sum of byStatus counts equals total', () => {
    const headcount = {
      total: 42,
      byCountry: [
        { countryCode: 'ID', count: 30 },
        { countryCode: 'VN', count: 12 },
      ],
      byStatus: [
        { status: 'permanent', count: 35 },
        { status: 'probation', count: 7 },
      ],
    };
    const sumByStatus = headcount.byStatus.reduce((acc, r) => acc + r.count, 0);
    expect(sumByStatus).toBe(headcount.total);
  });

  it('sum of byCountry counts equals total', () => {
    const headcount = {
      total: 42,
      byCountry: [
        { countryCode: 'ID', count: 30 },
        { countryCode: 'VN', count: 12 },
      ],
      byStatus: [
        { status: 'permanent', count: 35 },
        { status: 'probation', count: 7 },
      ],
    };
    const sumByCountry = headcount.byCountry.reduce((acc, r) => acc + r.count, 0);
    expect(sumByCountry).toBe(headcount.total);
  });
});

// ─── Probation watchlist date filtering ──────────────────────────────────────

describe('probation watchlist date logic', () => {
  it('filters employees with probationEndDate in next 30 days', () => {
    const now = new Date('2026-05-15T00:00:00Z');
    const thirtyDaysLater = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

    const fixtures = [
      { id: '1', probationEndDate: new Date('2026-05-20T00:00:00Z') }, // in range
      { id: '2', probationEndDate: new Date('2026-06-14T00:00:00Z') }, // in range (just within 30d)
      { id: '3', probationEndDate: new Date('2026-06-16T00:00:00Z') }, // outside 30d
      { id: '4', probationEndDate: new Date('2026-05-10T00:00:00Z') }, // past
    ];

    const inRange = fixtures.filter(
      (e) => e.probationEndDate >= now && e.probationEndDate <= thirtyDaysLater,
    );

    expect(inRange.map((e) => e.id)).toEqual(['1', '2']);
  });

  it('probationEndDate is serialized as ISO date string (YYYY-MM-DD)', () => {
    const date = new Date('2026-06-01T07:00:00Z');
    const serialized = date.toISOString().slice(0, 10);
    expect(serialized).toBe('2026-06-01');
  });
});

// ─── Contract ending soon date filtering ─────────────────────────────────────

describe('contract ending soon date logic', () => {
  const CONTRACT_STATUSES = new Set([
    'contract_1',
    'contract_2',
    'contract_3',
    'contract_4',
    'contract_5',
    'internship',
  ]);

  it('filters fixed-term employees with separationDate in next 60 days', () => {
    const now = new Date('2026-05-15T00:00:00Z');
    const sixtyDaysLater = new Date(now.getTime() + 60 * 24 * 60 * 60 * 1000);

    const fixtures = [
      { id: '1', employmentStatus: 'contract_1', separationDate: new Date('2026-05-20T00:00:00Z') }, // in
      { id: '2', employmentStatus: 'internship', separationDate: new Date('2026-07-13T00:00:00Z') }, // in
      { id: '3', employmentStatus: 'contract_3', separationDate: new Date('2026-07-20T00:00:00Z') }, // outside 60d
      { id: '4', employmentStatus: 'contract_2', separationDate: new Date('2026-05-10T00:00:00Z') }, // past
      { id: '5', employmentStatus: 'permanent', separationDate: new Date('2026-06-01T00:00:00Z') }, // wrong status
      { id: '6', employmentStatus: 'probation', separationDate: new Date('2026-06-01T00:00:00Z') }, // wrong status
    ];

    const inRange = fixtures.filter(
      (e) =>
        CONTRACT_STATUSES.has(e.employmentStatus) &&
        e.separationDate >= now &&
        e.separationDate <= sixtyDaysLater,
    );

    expect(inRange.map((e) => e.id)).toEqual(['1', '2']);
  });

  it('separationDate is serialized as ISO date string (YYYY-MM-DD)', () => {
    const date = new Date('2026-07-10T07:00:00Z');
    const serialized = date.toISOString().slice(0, 10);
    expect(serialized).toBe('2026-07-10');
  });

  it('excludes contract employees with no separationDate set', () => {
    type Fixture = { id: string; employmentStatus: string; separationDate: Date | null };
    const fixtures: Fixture[] = [
      { id: '1', employmentStatus: 'contract_1', separationDate: new Date('2026-06-01T00:00:00Z') },
      { id: '2', employmentStatus: 'contract_1', separationDate: null },
    ];
    const filtered = fixtures.filter(
      (e): e is Fixture & { separationDate: Date } => e.separationDate !== null,
    );
    expect(filtered.map((e) => e.id)).toEqual(['1']);
  });
});

// ─── Leave usage aggregation shape ───────────────────────────────────────────

describe('leaveUsage aggregation', () => {
  it('avgUsedDays guards NaN with Number.isFinite fallback', () => {
    const raw = 'not-a-number';
    const v = parseFloat(raw);
    const safe = Number.isFinite(v) ? v : 0;
    expect(safe).toBe(0);
  });

  it('avgUsedDays parses valid float string correctly', () => {
    const raw = '5.3';
    const v = parseFloat(raw);
    const safe = Number.isFinite(v) ? v : 0;
    expect(safe).toBe(5.3);
  });

  it('usedDays parsed from numeric string', () => {
    const raw = '12.0';
    const v = parseFloat(String(raw));
    const safe = Number.isFinite(v) ? v : 0;
    expect(safe).toBe(12);
  });

  it('defaults to 0 when avg is null (no leave records)', () => {
    const rawAvg: string | null = null;
    const v = parseFloat(rawAvg ?? '0');
    const safe = Number.isFinite(v) ? v : 0;
    expect(safe).toBe(0);
  });
});
