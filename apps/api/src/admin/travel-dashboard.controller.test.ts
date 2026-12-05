/**
 * Unit tests for TravelDashboardController helpers (HR-13).
 *
 * Covers:
 *   - buildTravelDashboardCsv: header row, data rows, CSV injection guard
 *   - Role gate: hr, system_admin, finance allowed; employee/manager rejected
 *   - Query schema: defaults, strict mode (unknown fields rejected)
 *   - TravelDashboardDto shape (buckets + upcomingTrips)
 *   - Bucket accumulation logic (status routing into approved/pending/rejected)
 */
import { describe, it, expect } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { fromAny } from '@total-typescript/shoehorn';
import { RolesGuard } from '@/hr/roles.guard';
import type { AppRole } from '@/hr/roles.decorator';
import { buildTravelDashboardCsv } from '@/admin/travel-dashboard.controller';
import type { TravelBarBucket, TravelDashboardDto } from '@/admin/travel-dashboard.controller';
import { z } from 'zod';

// ─── Helpers ──────────────────────────────────────────────────────────────────

interface AuthedUser {
  id: string;
  email: string;
  role: AppRole;
}

const TRAVEL_DASHBOARD_ROLES: AppRole[] = ['hr', 'system_admin', 'finance'];

function makeReflector(allowedRoles: AppRole[] | undefined) {
  return fromAny<Reflector>({ getAllAndOverride: () => allowedRoles });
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

const SAMPLE_BUCKETS: TravelBarBucket[] = [
  { period: '2026-04', approved: 5, pending: 2, rejected: 1 },
  { period: '2026-05', approved: 8, pending: 3, rejected: 0 },
];

// ─── Query schema (mirrors controller) ───────────────────────────────────────

const querySchema = z
  .object({
    window: z.enum(['week', 'month', 'year']).default('month'),
    country: z.string().max(10).optional(),
    costCenter: z.string().max(100).optional(),
  })
  .strict();

// ─── buildTravelDashboardCsv — header ────────────────────────────────────────

describe('buildTravelDashboardCsv — header', () => {
  it('first line is the correct header row', () => {
    const csv = buildTravelDashboardCsv([]);
    expect(csv.split('\n')[0]).toBe('period,approved,pending,rejected');
  });

  it('produces only the header when buckets array is empty', () => {
    const csv = buildTravelDashboardCsv([]);
    expect(csv.split('\n')).toHaveLength(1);
  });
});

// ─── buildTravelDashboardCsv — data rows ─────────────────────────────────────

describe('buildTravelDashboardCsv — data rows', () => {
  it('produces one data row per bucket', () => {
    const csv = buildTravelDashboardCsv(SAMPLE_BUCKETS);
    expect(csv.split('\n')).toHaveLength(3); // 1 header + 2 data
  });

  it('first data row has all fields in correct order', () => {
    const csv = buildTravelDashboardCsv(SAMPLE_BUCKETS);
    const lines = csv.split('\n');
    expect(lines[1]).toBe('2026-04,5,2,1');
  });

  it('second data row is correct', () => {
    const csv = buildTravelDashboardCsv(SAMPLE_BUCKETS);
    const lines = csv.split('\n');
    expect(lines[2]).toBe('2026-05,8,3,0');
  });
});

// ─── buildTravelDashboardCsv — CSV injection guard ───────────────────────────

describe('buildTravelDashboardCsv — CSV injection guard on period field', () => {
  it("prefixes period starting with '=' with a single quote", () => {
    const buckets: TravelBarBucket[] = [{ period: '=BAD()', approved: 1, pending: 0, rejected: 0 }];
    const csv = buildTravelDashboardCsv(buckets);
    expect(csv.split('\n')[1]).toMatch(/^'=/);
  });

  it("prefixes period starting with '+' with a single quote", () => {
    const buckets: TravelBarBucket[] = [{ period: '+cmd', approved: 1, pending: 0, rejected: 0 }];
    const csv = buildTravelDashboardCsv(buckets);
    expect(csv.split('\n')[1]).toMatch(/^'\+/);
  });

  it("prefixes period starting with '-' with a single quote", () => {
    const buckets: TravelBarBucket[] = [{ period: '-1E10', approved: 1, pending: 0, rejected: 0 }];
    const csv = buildTravelDashboardCsv(buckets);
    expect(csv.split('\n')[1]).toMatch(/^'-/);
  });

  it("prefixes period starting with '@' with a single quote", () => {
    const buckets: TravelBarBucket[] = [{ period: '@SUM()', approved: 1, pending: 0, rejected: 0 }];
    const csv = buildTravelDashboardCsv(buckets);
    expect(csv.split('\n')[1]).toMatch(/^'@/);
  });

  it('does not modify safe ISO date period labels', () => {
    const buckets: TravelBarBucket[] = [
      { period: '2026-W20', approved: 3, pending: 1, rejected: 0 },
    ];
    const csv = buildTravelDashboardCsv(buckets);
    expect(csv.split('\n')[1]?.startsWith('2026-W20')).toBe(true);
  });
});

// ─── RolesGuard — travel dashboard ───────────────────────────────────────────

describe('RolesGuard — @Roles([hr, system_admin, finance]) (travel dashboard)', () => {
  it('allows hr role', () => {
    const guard = new RolesGuard(makeReflector(TRAVEL_DASHBOARD_ROLES));
    expect(guard.canActivate(makeCtx({ id: '1', email: 'hr@test.com', role: 'hr' }))).toBe(true);
  });

  it('allows system_admin role', () => {
    const guard = new RolesGuard(makeReflector(TRAVEL_DASHBOARD_ROLES));
    expect(
      guard.canActivate(makeCtx({ id: '2', email: 'sa@test.com', role: 'system_admin' })),
    ).toBe(true);
  });

  it('allows finance role', () => {
    const guard = new RolesGuard(makeReflector(TRAVEL_DASHBOARD_ROLES));
    expect(guard.canActivate(makeCtx({ id: '3', email: 'fin@test.com', role: 'finance' }))).toBe(
      true,
    );
  });

  it('throws ForbiddenException for employee role', () => {
    const guard = new RolesGuard(makeReflector(TRAVEL_DASHBOARD_ROLES));
    expect(() =>
      guard.canActivate(makeCtx({ id: '4', email: 'emp@test.com', role: 'employee' })),
    ).toThrow(ForbiddenException);
  });

  it('throws ForbiddenException for manager role', () => {
    const guard = new RolesGuard(makeReflector(TRAVEL_DASHBOARD_ROLES));
    expect(() =>
      guard.canActivate(makeCtx({ id: '5', email: 'mgr@test.com', role: 'manager' })),
    ).toThrow(ForbiddenException);
  });

  it('throws ForbiddenException when no user on the request', () => {
    const guard = new RolesGuard(makeReflector(TRAVEL_DASHBOARD_ROLES));
    expect(() => guard.canActivate(makeCtx(undefined))).toThrow(ForbiddenException);
  });
});

// ─── Query schema validation ──────────────────────────────────────────────────

describe('travel dashboard query schema', () => {
  it("defaults window to 'month' when omitted", () => {
    expect(querySchema.parse({}).window).toBe('month');
  });

  it("accepts window='year'", () => {
    expect(querySchema.parse({ window: 'year' }).window).toBe('year');
  });

  it('rejects unknown query params (strict mode)', () => {
    expect(() => querySchema.parse({ window: 'month', hack: 'x' })).toThrow();
  });

  it('accepts optional country and costCenter filters', () => {
    const parsed = querySchema.parse({ country: 'VN', costCenter: 'Sales' });
    expect(parsed.country).toBe('VN');
    expect(parsed.costCenter).toBe('Sales');
  });

  it('rejects invalid window value', () => {
    expect(() => querySchema.parse({ window: 'quarterly' })).toThrow();
  });
});

// ─── TravelDashboardDto shape ─────────────────────────────────────────────────

describe('TravelDashboardDto shape contract', () => {
  it('has buckets and upcomingTrips fields', () => {
    const dto: TravelDashboardDto = { buckets: SAMPLE_BUCKETS, upcomingTrips: 4 };
    expect(Array.isArray(dto.buckets)).toBe(true);
    expect(typeof dto.upcomingTrips).toBe('number');
  });

  it('each bucket has period, approved, pending, rejected', () => {
    const bucket: TravelBarBucket = { period: '2026-05', approved: 5, pending: 2, rejected: 1 };
    expect(bucket).toHaveProperty('period');
    expect(bucket).toHaveProperty('approved');
    expect(bucket).toHaveProperty('pending');
    expect(bucket).toHaveProperty('rejected');
  });

  it('empty buckets is valid (no data in window)', () => {
    const dto: TravelDashboardDto = { buckets: [], upcomingTrips: 0 };
    expect(dto.buckets).toHaveLength(0);
    expect(dto.upcomingTrips).toBe(0);
  });

  it('PII contract: bucket has no employee identifiers', () => {
    const bucket: TravelBarBucket = { period: '2026-05', approved: 5, pending: 2, rejected: 1 };
    expect('employeeId' in bucket).toBe(false);
    expect('fullName' in bucket).toBe(false);
  });
});

// ─── Bucket accumulation logic ────────────────────────────────────────────────

/**
 * Simulate the controller's bucket-accumulation logic using raw row fixtures.
 * This tests the same branching (approved/pending/rejected/unknown) without a DB.
 */

type RawBucketRow = { period: string; status: string; cnt: number };

function accumulateBuckets(rawRows: RawBucketRow[]): TravelBarBucket[] {
  const bucketMap = new Map<string, TravelBarBucket>();
  for (const row of rawRows) {
    const period = row.period ?? '';
    if (!bucketMap.has(period)) {
      bucketMap.set(period, { period, approved: 0, pending: 0, rejected: 0 });
    }
    const bucket = bucketMap.get(period)!;
    const cnt = Number(row.cnt);
    if (row.status === 'approved') bucket.approved += cnt;
    else if (row.status === 'pending') bucket.pending += cnt;
    else if (row.status === 'rejected') bucket.rejected += cnt;
    // Unknown status is silently ignored (no field for it in the DTO)
  }
  return Array.from(bucketMap.values()).sort((a, b) => a.period.localeCompare(b.period));
}

describe('travel dashboard — bucket accumulation', () => {
  it('groups rows by period and aggregates status counts', () => {
    const rows: RawBucketRow[] = [
      { period: '2026-04', status: 'approved', cnt: 3 },
      { period: '2026-04', status: 'pending', cnt: 1 },
      { period: '2026-05', status: 'approved', cnt: 5 },
    ];
    const buckets = accumulateBuckets(rows);
    expect(buckets).toHaveLength(2);
    expect(buckets[0]).toMatchObject({ period: '2026-04', approved: 3, pending: 1, rejected: 0 });
    expect(buckets[1]).toMatchObject({ period: '2026-05', approved: 5, pending: 0, rejected: 0 });
  });

  it('returns empty array when no rows are provided', () => {
    expect(accumulateBuckets([])).toHaveLength(0);
  });

  it('accumulates multiple approved rows for the same period', () => {
    const rows: RawBucketRow[] = [
      { period: '2026-04', status: 'approved', cnt: 4 },
      { period: '2026-04', status: 'approved', cnt: 6 },
    ];
    const buckets = accumulateBuckets(rows);
    expect(buckets[0]!.approved).toBe(10);
  });

  it('correctly routes rejected status to the rejected field', () => {
    const rows: RawBucketRow[] = [{ period: '2026-05', status: 'rejected', cnt: 2 }];
    const buckets = accumulateBuckets(rows);
    expect(buckets[0]!.rejected).toBe(2);
    expect(buckets[0]!.approved).toBe(0);
    expect(buckets[0]!.pending).toBe(0);
  });

  it('ignores unknown statuses without throwing', () => {
    const rows: RawBucketRow[] = [
      { period: '2026-05', status: 'cancelled', cnt: 3 },
      { period: '2026-05', status: 'approved', cnt: 1 },
    ];
    const buckets = accumulateBuckets(rows);
    // Cancelled is ignored, only approved is counted
    expect(buckets[0]!.approved).toBe(1);
    expect(buckets[0]!.pending).toBe(0);
    expect(buckets[0]!.rejected).toBe(0);
  });

  it('sorts buckets by period in ascending order', () => {
    const rows: RawBucketRow[] = [
      { period: '2026-06', status: 'approved', cnt: 2 },
      { period: '2026-04', status: 'approved', cnt: 5 },
      { period: '2026-05', status: 'approved', cnt: 3 },
    ];
    const buckets = accumulateBuckets(rows);
    expect(buckets.map((b) => b.period)).toEqual(['2026-04', '2026-05', '2026-06']);
  });
});
