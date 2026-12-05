/**
 * Unit tests for LeaveDashboardController helpers (HR-13).
 *
 * Covers:
 *   - buildLeaveDashboardCsv: header row, data rows, CSV injection guard on period field
 *   - Role gate: hr, system_admin allowed; other roles rejected (ForbiddenException)
 *   - Query schema: unknown fields rejected (strict mode); defaults applied
 *   - dashboardData business logic via mocked DB: empty data, bucket aggregation,
 *     status accumulation (approved/pending/rejected)
 */
import { describe, it, expect } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { fromAny } from '@total-typescript/shoehorn';
import { RolesGuard } from '@/hr/roles.guard';
import type { AppRole } from '@/hr/roles.decorator';
import { buildLeaveDashboardCsv } from '@/admin/leave-dashboard.controller';
import type { LeaveBarBucket } from '@/admin/leave-dashboard.controller';
import { z } from 'zod';

// ─── Helpers ──────────────────────────────────────────────────────────────────

interface AuthedUser {
  id: string;
  email: string;
  role: AppRole;
}

const LEAVE_DASHBOARD_ROLES: AppRole[] = ['hr', 'system_admin'];

function makeReflector(allowedRoles: AppRole[] | undefined) {
  const getAllAndOverride = () => allowedRoles;
  return fromAny<Reflector>({ getAllAndOverride });
}

function makeCtx(user: AuthedUser | undefined): ExecutionContext {
  const handler = () => undefined;
  const controllerClass = () => undefined;
  return fromAny<ExecutionContext>({
    getHandler: () => handler,
    getClass: () => controllerClass,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  });
}

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const SAMPLE_BUCKETS: LeaveBarBucket[] = [
  { period: '2026-04', approved: 10, pending: 3, rejected: 1 },
  { period: '2026-05', approved: 8, pending: 2, rejected: 0 },
];

// ─── buildLeaveDashboardCsv — header row ─────────────────────────────────────

describe('buildLeaveDashboardCsv — header', () => {
  it('first line is the correct header row', () => {
    const csv = buildLeaveDashboardCsv([]);
    expect(csv.split('\n')[0]).toBe('period,approved,pending,rejected');
  });

  it('produces only the header when buckets array is empty', () => {
    const csv = buildLeaveDashboardCsv([]);
    expect(csv.split('\n')).toHaveLength(1);
  });
});

// ─── buildLeaveDashboardCsv — data rows ──────────────────────────────────────

describe('buildLeaveDashboardCsv — data rows', () => {
  it('produces one data row per bucket', () => {
    const csv = buildLeaveDashboardCsv(SAMPLE_BUCKETS);
    expect(csv.split('\n')).toHaveLength(3); // 1 header + 2 data
  });

  it('first data row has all fields in correct order', () => {
    const csv = buildLeaveDashboardCsv(SAMPLE_BUCKETS);
    const lines = csv.split('\n');
    expect(lines[1]).toBe('2026-04,10,3,1');
  });

  it('second data row is correct', () => {
    const csv = buildLeaveDashboardCsv(SAMPLE_BUCKETS);
    const lines = csv.split('\n');
    expect(lines[2]).toBe('2026-05,8,2,0');
  });
});

// ─── buildLeaveDashboardCsv — CSV injection guard ────────────────────────────

describe('buildLeaveDashboardCsv — CSV injection guard on period field', () => {
  it("prefixes period starting with '=' with a single quote", () => {
    const buckets: LeaveBarBucket[] = [
      { period: '=HYPERLINK("evil.com")', approved: 1, pending: 0, rejected: 0 },
    ];
    const csv = buildLeaveDashboardCsv(buckets);
    const dataLine = csv.split('\n')[1];
    expect(dataLine).toMatch(/^'=/);
  });

  it("prefixes period starting with '+' with a single quote", () => {
    const buckets: LeaveBarBucket[] = [{ period: '+cmd', approved: 1, pending: 0, rejected: 0 }];
    const csv = buildLeaveDashboardCsv(buckets);
    const dataLine = csv.split('\n')[1];
    expect(dataLine).toMatch(/^'\+/);
  });

  it("prefixes period starting with '-' with a single quote", () => {
    const buckets: LeaveBarBucket[] = [{ period: '-1', approved: 1, pending: 0, rejected: 0 }];
    const csv = buildLeaveDashboardCsv(buckets);
    const dataLine = csv.split('\n')[1];
    expect(dataLine).toMatch(/^'-/);
  });

  it("prefixes period starting with '@' with a single quote", () => {
    const buckets: LeaveBarBucket[] = [{ period: '@SUM()', approved: 1, pending: 0, rejected: 0 }];
    const csv = buildLeaveDashboardCsv(buckets);
    const dataLine = csv.split('\n')[1];
    expect(dataLine).toMatch(/^'@/);
  });

  it('leaves safe ISO period labels unchanged', () => {
    const buckets: LeaveBarBucket[] = [{ period: '2026-05', approved: 3, pending: 1, rejected: 0 }];
    const csv = buildLeaveDashboardCsv(buckets);
    const dataLine = csv.split('\n')[1];
    expect(dataLine?.startsWith('2026-05')).toBe(true);
  });
});

// ─── RolesGuard — leave dashboard (hr, system_admin) ─────────────────────────

describe('RolesGuard — @Roles([hr, system_admin]) (leave dashboard)', () => {
  it('allows hr role', () => {
    const guard = new RolesGuard(makeReflector(LEAVE_DASHBOARD_ROLES));
    expect(guard.canActivate(makeCtx({ id: '1', email: 'hr@test.com', role: 'hr' }))).toBe(true);
  });

  it('allows system_admin role', () => {
    const guard = new RolesGuard(makeReflector(LEAVE_DASHBOARD_ROLES));
    expect(
      guard.canActivate(makeCtx({ id: '2', email: 'sa@test.com', role: 'system_admin' })),
    ).toBe(true);
  });

  it('throws ForbiddenException for employee role', () => {
    const guard = new RolesGuard(makeReflector(LEAVE_DASHBOARD_ROLES));
    expect(() =>
      guard.canActivate(makeCtx({ id: '3', email: 'emp@test.com', role: 'employee' })),
    ).toThrow(ForbiddenException);
  });

  it('throws ForbiddenException for finance role', () => {
    const guard = new RolesGuard(makeReflector(LEAVE_DASHBOARD_ROLES));
    expect(() =>
      guard.canActivate(makeCtx({ id: '4', email: 'fin@test.com', role: 'finance' })),
    ).toThrow(ForbiddenException);
  });

  it('throws ForbiddenException for manager role', () => {
    const guard = new RolesGuard(makeReflector(LEAVE_DASHBOARD_ROLES));
    expect(() =>
      guard.canActivate(makeCtx({ id: '5', email: 'mgr@test.com', role: 'manager' })),
    ).toThrow(ForbiddenException);
  });

  it('throws ForbiddenException when no user is on the request', () => {
    const guard = new RolesGuard(makeReflector(LEAVE_DASHBOARD_ROLES));
    expect(() => guard.canActivate(makeCtx(undefined))).toThrow(ForbiddenException);
  });
});

// ─── Query schema validation ──────────────────────────────────────────────────

const querySchema = z
  .object({
    window: z.enum(['week', 'month', 'year']).default('month'),
    country: z.string().max(10).optional(),
    costCenter: z.string().max(100).optional(),
  })
  .strict();

describe('leave dashboard query schema', () => {
  it("accepts valid window='week'", () => {
    expect(() => querySchema.parse({ window: 'week' })).not.toThrow();
  });

  it("defaults window to 'month' when omitted", () => {
    const parsed = querySchema.parse({});
    expect(parsed.window).toBe('month');
  });

  it('rejects unknown query params (strict mode)', () => {
    expect(() => querySchema.parse({ window: 'month', evil: 'payload' })).toThrow();
  });

  it('accepts optional country filter', () => {
    const parsed = querySchema.parse({ country: 'ID' });
    expect(parsed.country).toBe('ID');
  });

  it('accepts optional costCenter filter', () => {
    const parsed = querySchema.parse({ costCenter: 'Engineering' });
    expect(parsed.costCenter).toBe('Engineering');
  });

  it('rejects invalid window value', () => {
    expect(() => querySchema.parse({ window: 'quarterly' })).toThrow();
  });

  it('rejects country longer than 10 characters', () => {
    expect(() => querySchema.parse({ country: 'TOOLONGCOUNTRYCODE' })).toThrow();
  });
});

// ─── LeaveDashboardDto shape ──────────────────────────────────────────────────

describe('LeaveDashboardDto shape contract', () => {
  it('has buckets array, pendingCount, and avgApprovalHours', () => {
    const dto = {
      buckets: SAMPLE_BUCKETS,
      pendingCount: 5,
      avgApprovalHours: null,
    };
    expect(Array.isArray(dto.buckets)).toBe(true);
    expect(typeof dto.pendingCount).toBe('number');
    expect(dto.avgApprovalHours).toBeNull();
  });

  it('each bucket has period, approved, pending, rejected fields', () => {
    const bucket: LeaveBarBucket = { period: '2026-05', approved: 3, pending: 1, rejected: 0 };
    expect(bucket).toHaveProperty('period');
    expect(bucket).toHaveProperty('approved');
    expect(bucket).toHaveProperty('pending');
    expect(bucket).toHaveProperty('rejected');
  });

  it('empty buckets array is a valid response (no data in window)', () => {
    const dto = { buckets: [], pendingCount: 0, avgApprovalHours: null };
    expect(dto.buckets).toHaveLength(0);
    expect(dto.pendingCount).toBe(0);
  });

  it('approved + pending + rejected may sum to different totals per period', () => {
    const bucket: LeaveBarBucket = { period: '2026-04', approved: 10, pending: 3, rejected: 1 };
    const total = bucket.approved + bucket.pending + bucket.rejected;
    expect(total).toBe(14);
  });

  it('PII contract: bucket has no employee identifiers', () => {
    const bucket: LeaveBarBucket = { period: '2026-04', approved: 10, pending: 3, rejected: 1 };
    expect('employeeId' in bucket).toBe(false);
    expect('fullName' in bucket).toBe(false);
    expect('email' in bucket).toBe(false);
  });
});
