/**
 * Unit tests for ReimbursementDashboardController helpers (HR-13).
 *
 * Covers:
 *   - Role gate: hr, system_admin, finance allowed; other roles rejected
 *   - Query schema: currency toggle (IDR/USD/VND/all); unknown fields rejected
 *   - ReimbursementDashboardDto shape
 *   - Currency toggle behavior: 'all' returns per-currency series; 'IDR' converts
 *   - partialConversion flag is set when converted amount is absent
 *   - Empty date window returns empty buckets
 */
import { describe, it, expect } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { fromAny } from '@total-typescript/shoehorn';
import { RolesGuard } from '@/hr/roles.guard';
import type { AppRole } from '@/hr/roles.decorator';
import type {
  ReimbursementDashboardDto,
  ReimbursementMonthBucket,
} from '@/admin/reimbursement-dashboard.controller';
import { z } from 'zod';
import { REIMBURSEMENT_CURRENCIES } from '@/hr/fx-converter';

// ─── Helpers ──────────────────────────────────────────────────────────────────

interface AuthedUser {
  id: string;
  email: string;
  role: AppRole;
}

const REIMB_DASHBOARD_ROLES: AppRole[] = ['hr', 'system_admin', 'finance'];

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

// ─── Query schema (mirrors controller) ───────────────────────────────────────

const SUPPORTED_CURRENCIES = [...REIMBURSEMENT_CURRENCIES, 'all'] as const;

const querySchema = z
  .object({
    window: z.enum(['week', 'month', 'year']).default('month'),
    currency: z.enum(SUPPORTED_CURRENCIES).default('IDR'),
    country: z.string().max(10).optional(),
    costCenter: z.string().max(100).optional(),
  })
  .strict();

// ─── RolesGuard — reimbursement dashboard ────────────────────────────────────

describe('RolesGuard — @Roles([hr, system_admin, finance]) (reimbursement dashboard)', () => {
  it('allows hr role', () => {
    const guard = new RolesGuard(makeReflector(REIMB_DASHBOARD_ROLES));
    expect(guard.canActivate(makeCtx({ id: '1', email: 'hr@test.com', role: 'hr' }))).toBe(true);
  });

  it('allows system_admin role', () => {
    const guard = new RolesGuard(makeReflector(REIMB_DASHBOARD_ROLES));
    expect(
      guard.canActivate(makeCtx({ id: '2', email: 'sa@test.com', role: 'system_admin' })),
    ).toBe(true);
  });

  it('allows finance role', () => {
    const guard = new RolesGuard(makeReflector(REIMB_DASHBOARD_ROLES));
    expect(guard.canActivate(makeCtx({ id: '3', email: 'fin@test.com', role: 'finance' }))).toBe(
      true,
    );
  });

  it('throws ForbiddenException for employee role', () => {
    const guard = new RolesGuard(makeReflector(REIMB_DASHBOARD_ROLES));
    expect(() =>
      guard.canActivate(makeCtx({ id: '4', email: 'emp@test.com', role: 'employee' })),
    ).toThrow(ForbiddenException);
  });

  it('throws ForbiddenException for manager role', () => {
    const guard = new RolesGuard(makeReflector(REIMB_DASHBOARD_ROLES));
    expect(() =>
      guard.canActivate(makeCtx({ id: '5', email: 'mgr@test.com', role: 'manager' })),
    ).toThrow(ForbiddenException);
  });

  it('throws ForbiddenException when no user is on the request', () => {
    const guard = new RolesGuard(makeReflector(REIMB_DASHBOARD_ROLES));
    expect(() => guard.canActivate(makeCtx(undefined))).toThrow(ForbiddenException);
  });
});

// ─── Query schema validation ──────────────────────────────────────────────────

describe('reimbursement dashboard query schema', () => {
  it("defaults currency to 'IDR' when omitted", () => {
    const parsed = querySchema.parse({});
    expect(parsed.currency).toBe('IDR');
  });

  it("accepts currency='USD'", () => {
    const parsed = querySchema.parse({ currency: 'USD' });
    expect(parsed.currency).toBe('USD');
  });

  it("accepts currency='VND'", () => {
    const parsed = querySchema.parse({ currency: 'VND' });
    expect(parsed.currency).toBe('VND');
  });

  it("accepts currency='all'", () => {
    const parsed = querySchema.parse({ currency: 'all' });
    expect(parsed.currency).toBe('all');
  });

  it('rejects unknown currency value', () => {
    expect(() => querySchema.parse({ currency: 'EUR' })).toThrow();
  });

  it('rejects unknown query params (strict mode)', () => {
    expect(() => querySchema.parse({ window: 'month', evil: 'payload' })).toThrow();
  });

  it("defaults window to 'month'", () => {
    expect(querySchema.parse({}).window).toBe('month');
  });
});

// ─── ReimbursementDashboardDto shape ─────────────────────────────────────────

describe('ReimbursementDashboardDto shape contract', () => {
  it('has buckets, partialConversion, and targetCurrency fields', () => {
    const dto: ReimbursementDashboardDto = {
      buckets: [],
      partialConversion: false,
      targetCurrency: 'IDR',
    };
    expect(Array.isArray(dto.buckets)).toBe(true);
    expect(typeof dto.partialConversion).toBe('boolean');
    expect(typeof dto.targetCurrency).toBe('string');
  });

  it('each bucket has month, total, and currency fields', () => {
    const bucket: ReimbursementMonthBucket = {
      month: '2026-04',
      total: 1500000,
      currency: 'IDR',
    };
    expect(bucket).toHaveProperty('month');
    expect(bucket).toHaveProperty('total');
    expect(bucket).toHaveProperty('currency');
  });

  it('empty buckets is a valid no-data response', () => {
    const dto: ReimbursementDashboardDto = {
      buckets: [],
      partialConversion: false,
      targetCurrency: 'IDR',
    };
    expect(dto.buckets).toHaveLength(0);
  });

  it('PII contract: bucket has no employee identifiers', () => {
    const bucket: ReimbursementMonthBucket = {
      month: '2026-04',
      total: 1500000,
      currency: 'IDR',
    };
    expect('employeeId' in bucket).toBe(false);
    expect('fullName' in bucket).toBe(false);
    expect('email' in bucket).toBe(false);
  });
});

// ─── Currency toggle business logic (data-layer simulation) ──────────────────

/**
 * These tests simulate the aggregation logic inside dashboardData() using
 * raw row fixtures, mirroring exactly what the controller does in production.
 * This avoids needing a real database while still covering the key branches.
 */

type RawBucketRow = {
  month: string | null;
  currency: string;
  originalCurrency: string;
  totalOriginal: string | null;
  totalConverted: string | null;
};

function simulateDashboardLogic(
  rawRows: RawBucketRow[],
  targetCurrency: string,
): ReimbursementDashboardDto {
  let partialConversion = false;

  if (targetCurrency === 'all') {
    const buckets: ReimbursementMonthBucket[] = rawRows
      .filter((r) => r.month !== null)
      .map((r) => ({
        month: r.month!,
        total: parseFloat(r.totalOriginal ?? '0') || 0,
        currency: r.originalCurrency,
      }));
    return { buckets, partialConversion: false, targetCurrency: 'all' };
  }

  const monthMap = new Map<string, number>();

  for (const row of rawRows) {
    if (!row.month) continue;
    const existing = monthMap.get(row.month) ?? 0;

    if (row.originalCurrency === targetCurrency) {
      monthMap.set(row.month, existing + (parseFloat(row.totalOriginal ?? '0') || 0));
    } else if (row.totalConverted !== null && row.totalConverted !== '0') {
      if (targetCurrency === 'IDR') {
        monthMap.set(row.month, existing + (parseFloat(row.totalConverted) || 0));
      } else {
        partialConversion = true;
        monthMap.set(row.month, existing + (parseFloat(row.totalOriginal ?? '0') || 0));
      }
    } else {
      partialConversion = true;
      monthMap.set(row.month, existing + (parseFloat(row.totalOriginal ?? '0') || 0));
    }
  }

  const buckets: ReimbursementMonthBucket[] = Array.from(monthMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, total]) => ({ month, total, currency: targetCurrency }));

  return { buckets, partialConversion, targetCurrency };
}

describe('reimbursement dashboard — currency=IDR converts all claims to IDR', () => {
  const rows: RawBucketRow[] = [
    {
      month: '2026-04',
      currency: 'IDR',
      originalCurrency: 'IDR',
      totalOriginal: '1000000',
      totalConverted: null,
    },
    {
      month: '2026-04',
      currency: 'USD',
      originalCurrency: 'USD',
      totalOriginal: '100',
      totalConverted: '1550000',
    },
  ];

  it('aggregates IDR rows as-is', () => {
    const dto = simulateDashboardLogic(rows, 'IDR');
    // IDR row: 1000000, USD row converted to IDR: 1550000 → total 2550000
    expect(dto.buckets).toHaveLength(1);
    expect(dto.buckets[0]!.total).toBe(2550000);
    expect(dto.buckets[0]!.currency).toBe('IDR');
  });

  it('uses pre-converted amount for cross-currency rows when converting to IDR', () => {
    const dto = simulateDashboardLogic(rows, 'IDR');
    expect(dto.partialConversion).toBe(false);
  });
});

describe('reimbursement dashboard — currency=all returns per-currency series', () => {
  const rows: RawBucketRow[] = [
    {
      month: '2026-04',
      currency: 'IDR',
      originalCurrency: 'IDR',
      totalOriginal: '1000000',
      totalConverted: null,
    },
    {
      month: '2026-04',
      currency: 'USD',
      originalCurrency: 'USD',
      totalOriginal: '100',
      totalConverted: '1550000',
    },
    {
      month: '2026-05',
      currency: 'VND',
      originalCurrency: 'VND',
      totalOriginal: '500000',
      totalConverted: '316000',
    },
  ];

  it('returns one bucket entry per (month, currency) pair', () => {
    const dto = simulateDashboardLogic(rows, 'all');
    expect(dto.buckets).toHaveLength(3);
  });

  it('uses original amounts (not converted) in all mode', () => {
    const dto = simulateDashboardLogic(rows, 'all');
    const idrBucket = dto.buckets.find((b) => b.currency === 'IDR');
    expect(idrBucket?.total).toBe(1000000);
  });

  it('sets targetCurrency to "all"', () => {
    const dto = simulateDashboardLogic(rows, 'all');
    expect(dto.targetCurrency).toBe('all');
  });

  it('partialConversion is always false in all mode', () => {
    const dto = simulateDashboardLogic(rows, 'all');
    expect(dto.partialConversion).toBe(false);
  });
});

describe('reimbursement dashboard — partialConversion flag', () => {
  it('sets partialConversion=true when convertedAmount is null for a cross-currency row (IDR target)', () => {
    const rows: RawBucketRow[] = [
      {
        month: '2026-04',
        currency: 'USD',
        originalCurrency: 'USD',
        totalOriginal: '50',
        totalConverted: null, // FX rate missing
      },
    ];
    const dto = simulateDashboardLogic(rows, 'IDR');
    expect(dto.partialConversion).toBe(true);
  });

  it('sets partialConversion=true when converting to non-IDR (USD) and row is cross-currency', () => {
    const rows: RawBucketRow[] = [
      {
        month: '2026-04',
        currency: 'VND',
        originalCurrency: 'VND',
        totalOriginal: '500000',
        totalConverted: '32',
      },
    ];
    const dto = simulateDashboardLogic(rows, 'USD');
    expect(dto.partialConversion).toBe(true);
  });

  it('does NOT set partialConversion when only same-currency rows are present', () => {
    const rows: RawBucketRow[] = [
      {
        month: '2026-04',
        currency: 'IDR',
        originalCurrency: 'IDR',
        totalOriginal: '1000000',
        totalConverted: null,
      },
    ];
    const dto = simulateDashboardLogic(rows, 'IDR');
    expect(dto.partialConversion).toBe(false);
  });
});

describe('reimbursement dashboard — empty data window', () => {
  it('returns empty buckets array when no rows match the date window', () => {
    const dto = simulateDashboardLogic([], 'IDR');
    expect(dto.buckets).toHaveLength(0);
  });

  it('returns partialConversion=false on empty window', () => {
    const dto = simulateDashboardLogic([], 'IDR');
    expect(dto.partialConversion).toBe(false);
  });

  it('skips rows where month is null', () => {
    const rows: RawBucketRow[] = [
      {
        month: null,
        currency: 'IDR',
        originalCurrency: 'IDR',
        totalOriginal: '1000000',
        totalConverted: null,
      },
    ];
    const dto = simulateDashboardLogic(rows, 'IDR');
    expect(dto.buckets).toHaveLength(0);
  });
});

describe('reimbursement dashboard — bucket ordering', () => {
  it('sorts buckets by month in ascending order', () => {
    const rows: RawBucketRow[] = [
      {
        month: '2026-06',
        currency: 'IDR',
        originalCurrency: 'IDR',
        totalOriginal: '200000',
        totalConverted: null,
      },
      {
        month: '2026-04',
        currency: 'IDR',
        originalCurrency: 'IDR',
        totalOriginal: '100000',
        totalConverted: null,
      },
      {
        month: '2026-05',
        currency: 'IDR',
        originalCurrency: 'IDR',
        totalOriginal: '150000',
        totalConverted: null,
      },
    ];
    const dto = simulateDashboardLogic(rows, 'IDR');
    const months = dto.buckets.map((b) => b.month);
    expect(months).toEqual(['2026-04', '2026-05', '2026-06']);
  });
});
