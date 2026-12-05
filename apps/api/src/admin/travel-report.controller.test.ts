/**
 * Unit tests for TravelReportController helpers (HR-13).
 *
 * Covers:
 *   - buildTravelCsv: header row, data rows, CSV injection guard on string fields
 *   - buildTravelCsv: international flag serialization (yes/no)
 *   - buildTravelCsv: cells with commas/quotes are properly quoted
 *   - Role gate: hr, system_admin, finance allowed; employee/manager rejected
 *   - Query schema: date regex validation, from > to validation logic,
 *     status enum, unknown fields rejected
 *   - hasMore logic (row count exceeds ROW_LIMIT)
 *   - TravelReportRow shape contract
 */
import { describe, it, expect } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { fromAny } from '@total-typescript/shoehorn';
import { RolesGuard } from '@/hr/roles.guard';
import type { AppRole } from '@/hr/roles.decorator';
import { buildTravelCsv } from '@/admin/travel-report.controller';
import type { TravelReportRow } from '@/admin/travel-report.controller';
import { z } from 'zod';
import { StructuredHttpException } from '@/common/errors/structured-http.exception';

// ─── Helpers ──────────────────────────────────────────────────────────────────

interface AuthedUser {
  id: string;
  email: string;
  role: AppRole;
}

const TRAVEL_REPORT_ROLES: AppRole[] = ['hr', 'system_admin', 'finance'];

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

const SAMPLE_ROW: TravelReportRow = {
  id: 'travel-uuid-1',
  employeeCode: 'EMP001',
  fullName: 'Alice Smith',
  costCenter: 'Engineering',
  countryCode: 'ID',
  destination: 'Tokyo',
  isInternational: true,
  startDate: '2026-05-10',
  endDate: '2026-05-15',
  status: 'approved',
  submittedAt: '2026-04-20 10:00:00',
  approvedLineCount: 0,
  approvedTotalConverted: null,
};

// ─── Query schema (mirrors controller) ───────────────────────────────────────

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const querySchema = z
  .object({
    from: z.string().regex(DATE_RE, 'from must be YYYY-MM-DD').optional(),
    to: z.string().regex(DATE_RE, 'to must be YYYY-MM-DD').optional(),
    status: z.enum(['pending', 'approved', 'rejected', 'cancelled']).optional(),
    country: z.string().max(10).optional(),
    employeeId: z.string().uuid().optional(),
    originalCurrency: z.string().length(3).toUpperCase().optional(),
  })
  .strict();

function parseQuery(rawQuery: Record<string, string>) {
  const parsed = querySchema.parse(rawQuery);
  if (parsed.from && parsed.to && parsed.from > parsed.to) {
    throw new StructuredHttpException({
      status: 400,
      error: 'Bad Request',
      message: 'The "from" date must not be after the "to" date.',
      code: 'REIMB_REPORT_DATE_RANGE_INVALID',
      field: 'to',
    });
  }
  return parsed;
}

// ─── buildTravelCsv — header ──────────────────────────────────────────────────

describe('buildTravelCsv — header', () => {
  it('first line contains all expected column names', () => {
    const csv = buildTravelCsv([]);
    const header = csv.split('\n')[0];
    expect(header).toContain('employee_code');
    expect(header).toContain('full_name');
    expect(header).toContain('cost_center');
    expect(header).toContain('country');
    expect(header).toContain('destination');
    expect(header).toContain('international');
    expect(header).toContain('start_date');
    expect(header).toContain('end_date');
    expect(header).toContain('status');
    expect(header).toContain('submitted_at');
    expect(header).toContain('approved_line_count');
    expect(header).toContain('approved_total_converted');
  });

  it('produces only the header when rows array is empty', () => {
    const csv = buildTravelCsv([]);
    expect(csv.split('\n')).toHaveLength(1);
  });
});

// ─── buildTravelCsv — data rows ──────────────────────────────────────────────

describe('buildTravelCsv — data rows', () => {
  it('produces one data row per input row', () => {
    const csv = buildTravelCsv([SAMPLE_ROW]);
    expect(csv.split('\n')).toHaveLength(2); // 1 header + 1 data
  });

  it('serializes isInternational=true as "yes"', () => {
    const csv = buildTravelCsv([SAMPLE_ROW]);
    const dataLine = csv.split('\n')[1] ?? '';
    expect(dataLine).toContain('yes');
  });

  it('serializes isInternational=false as "no"', () => {
    const domesticRow: TravelReportRow = { ...SAMPLE_ROW, isInternational: false };
    const csv = buildTravelCsv([domesticRow]);
    const dataLine = csv.split('\n')[1] ?? '';
    expect(dataLine).toContain('no');
  });

  it('includes employee code, full name, and status in data row', () => {
    const csv = buildTravelCsv([SAMPLE_ROW]);
    const dataLine = csv.split('\n')[1] ?? '';
    expect(dataLine).toContain('EMP001');
    expect(dataLine).toContain('Alice Smith');
    expect(dataLine).toContain('approved');
  });

  it('renders approvedLineCount=0 and empty approvedTotalConverted when no approved lines', () => {
    const row: TravelReportRow = {
      ...SAMPLE_ROW,
      approvedLineCount: 0,
      approvedTotalConverted: null,
    };
    const csv = buildTravelCsv([row]);
    const cells = (csv.split('\n')[1] ?? '').split(',');
    // approvedLineCount is 10th col (0-indexed: 9), approvedTotalConverted is 11th (10)
    expect(cells[10]).toBe('0');
    expect(cells[11]).toBe('');
  });

  it('renders approvedLineCount and approvedTotalConverted when approved lines exist', () => {
    const row: TravelReportRow = {
      ...SAMPLE_ROW,
      approvedLineCount: 3,
      approvedTotalConverted: '4500000.00',
    };
    const csv = buildTravelCsv([row]);
    const cells = (csv.split('\n')[1] ?? '').split(',');
    expect(cells[10]).toBe('3');
    expect(cells[11]).toBe('4500000.00');
  });
});

// ─── buildTravelCsv — CSV injection guard ────────────────────────────────────

describe('buildTravelCsv — CSV injection guard on string fields', () => {
  it("prefixes destination starting with '=' with a single quote", () => {
    const row: TravelReportRow = { ...SAMPLE_ROW, destination: '=HYPERLINK("evil.com")' };
    const csv = buildTravelCsv([row]);
    expect(csv).toContain("'=HYPERLINK");
  });

  it("prefixes destination starting with '+' with a single quote", () => {
    const row: TravelReportRow = { ...SAMPLE_ROW, destination: '+cmd' };
    const csv = buildTravelCsv([row]);
    expect(csv).toContain("'+cmd");
  });

  it("prefixes destination starting with '-' with a single quote", () => {
    const row: TravelReportRow = { ...SAMPLE_ROW, destination: '-9+2' };
    const csv = buildTravelCsv([row]);
    expect(csv).toContain("'-9+2");
  });

  it("prefixes destination starting with '@' with a single quote", () => {
    const row: TravelReportRow = { ...SAMPLE_ROW, destination: '@EXEC' };
    const csv = buildTravelCsv([row]);
    expect(csv).toContain("'@EXEC");
  });

  it('quotes destination that contains a comma', () => {
    const row: TravelReportRow = { ...SAMPLE_ROW, destination: 'Tokyo, Osaka' };
    const csv = buildTravelCsv([row]);
    expect(csv).toContain('"Tokyo, Osaka"');
  });

  it('escapes double-quotes inside a destination field', () => {
    const row: TravelReportRow = { ...SAMPLE_ROW, destination: 'Hotel "Hilton"' };
    const csv = buildTravelCsv([row]);
    expect(csv).toContain('"Hotel ""Hilton"""');
  });
});

// ─── RolesGuard — travel report ──────────────────────────────────────────────

describe('RolesGuard — @Roles([hr, system_admin, finance]) (travel report)', () => {
  it('allows hr role', () => {
    const guard = new RolesGuard(makeReflector(TRAVEL_REPORT_ROLES));
    expect(guard.canActivate(makeCtx({ id: '1', email: 'hr@test.com', role: 'hr' }))).toBe(true);
  });

  it('allows system_admin role', () => {
    const guard = new RolesGuard(makeReflector(TRAVEL_REPORT_ROLES));
    expect(
      guard.canActivate(makeCtx({ id: '2', email: 'sa@test.com', role: 'system_admin' })),
    ).toBe(true);
  });

  it('allows finance role', () => {
    const guard = new RolesGuard(makeReflector(TRAVEL_REPORT_ROLES));
    expect(guard.canActivate(makeCtx({ id: '3', email: 'fin@test.com', role: 'finance' }))).toBe(
      true,
    );
  });

  it('throws ForbiddenException for employee role', () => {
    const guard = new RolesGuard(makeReflector(TRAVEL_REPORT_ROLES));
    expect(() =>
      guard.canActivate(makeCtx({ id: '4', email: 'emp@test.com', role: 'employee' })),
    ).toThrow(ForbiddenException);
  });

  it('throws ForbiddenException for manager role', () => {
    const guard = new RolesGuard(makeReflector(TRAVEL_REPORT_ROLES));
    expect(() =>
      guard.canActivate(makeCtx({ id: '5', email: 'mgr@test.com', role: 'manager' })),
    ).toThrow(ForbiddenException);
  });

  it('throws ForbiddenException when no user is on the request', () => {
    const guard = new RolesGuard(makeReflector(TRAVEL_REPORT_ROLES));
    expect(() => guard.canActivate(makeCtx(undefined))).toThrow(ForbiddenException);
  });
});

// ─── Query schema validation ──────────────────────────────────────────────────

describe('travel report query schema', () => {
  it('accepts valid YYYY-MM-DD from date', () => {
    expect(() => querySchema.parse({ from: '2026-01-01' })).not.toThrow();
  });

  it('rejects invalid date format for from', () => {
    expect(() => querySchema.parse({ from: '2026/01/01' })).toThrow();
  });

  it('rejects partial date for to', () => {
    expect(() => querySchema.parse({ to: '2026-01' })).toThrow();
  });

  it('accepts valid status values', () => {
    for (const status of ['pending', 'approved', 'rejected', 'cancelled'] as const) {
      expect(() => querySchema.parse({ status })).not.toThrow();
    }
  });

  it('rejects invalid status value', () => {
    expect(() => querySchema.parse({ status: 'completed' })).toThrow();
  });

  it('accepts valid UUID for employeeId', () => {
    expect(() =>
      querySchema.parse({ employeeId: '123e4567-e89b-12d3-a456-426614174000' }),
    ).not.toThrow();
  });

  it('rejects non-UUID employeeId', () => {
    expect(() => querySchema.parse({ employeeId: 'not-a-uuid' })).toThrow();
  });

  it('rejects unknown query params (strict mode)', () => {
    expect(() => querySchema.parse({ window: 'month' })).toThrow();
  });

  it('accepts valid 3-letter originalCurrency', () => {
    expect(() => querySchema.parse({ originalCurrency: 'USD' })).not.toThrow();
  });

  it('rejects originalCurrency shorter than 3 chars', () => {
    expect(() => querySchema.parse({ originalCurrency: 'US' })).toThrow();
  });

  it('rejects originalCurrency longer than 3 chars', () => {
    expect(() => querySchema.parse({ originalCurrency: 'USDT' })).toThrow();
  });
});

// ─── Date range validation (from > to) ───────────────────────────────────────

describe('travel report parseQuery — date range validation', () => {
  it('throws StructuredHttpException when from > to', () => {
    expect(() => parseQuery({ from: '2026-05-15', to: '2026-05-01' })).toThrow(
      StructuredHttpException,
    );
  });

  it('does not throw when from === to', () => {
    expect(() => parseQuery({ from: '2026-05-01', to: '2026-05-01' })).not.toThrow();
  });

  it('does not throw when from < to', () => {
    expect(() => parseQuery({ from: '2026-05-01', to: '2026-05-31' })).not.toThrow();
  });

  it('does not throw when only from is provided', () => {
    expect(() => parseQuery({ from: '2026-05-01' })).not.toThrow();
  });

  it('does not throw when neither from nor to is provided', () => {
    expect(() => parseQuery({})).not.toThrow();
  });

  it('date range error has field="to"', () => {
    let thrown: StructuredHttpException | null = null;
    try {
      parseQuery({ from: '2026-06-01', to: '2026-05-01' });
    } catch (e) {
      thrown = e as StructuredHttpException;
    }
    expect(thrown?.field).toBe('to');
  });
});

// ─── hasMore logic ────────────────────────────────────────────────────────────

describe('travel report — hasMore flag', () => {
  const ROW_LIMIT = 5_000;

  it('hasMore is true when fetched rows exceed ROW_LIMIT', () => {
    const rows = Array.from({ length: ROW_LIMIT + 1 }, (_, i) => ({
      ...SAMPLE_ROW,
      id: `id-${i}`,
    }));
    const hasMore = rows.length > ROW_LIMIT;
    const sliced = rows.slice(0, ROW_LIMIT);
    expect(hasMore).toBe(true);
    expect(sliced).toHaveLength(ROW_LIMIT);
  });

  it('hasMore is false when fetched rows are exactly ROW_LIMIT', () => {
    const rows = Array.from({ length: ROW_LIMIT }, (_, i) => ({
      ...SAMPLE_ROW,
      id: `id-${i}`,
    }));
    expect(rows.length > ROW_LIMIT).toBe(false);
  });

  it('hasMore is false when fetched rows are fewer than ROW_LIMIT', () => {
    const rows = [SAMPLE_ROW];
    expect(rows.length > ROW_LIMIT).toBe(false);
  });
});

// ─── TravelReportRow shape ────────────────────────────────────────────────────

describe('TravelReportRow shape contract', () => {
  it('has all required fields', () => {
    const row: TravelReportRow = SAMPLE_ROW;
    expect(row.id).toBeDefined();
    expect(row.employeeCode).toBeDefined();
    expect(row.fullName).toBeDefined();
    expect(row.countryCode).toBeDefined();
    expect(row.destination).toBeDefined();
    expect(typeof row.isInternational).toBe('boolean');
    expect(row.startDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(row.endDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(row.status).toBeDefined();
    expect(row.submittedAt).toBeDefined();
    expect(typeof row.approvedLineCount).toBe('number');
    // approvedTotalConverted is null when no approved lines
    expect(
      row.approvedTotalConverted === null || typeof row.approvedTotalConverted === 'string',
    ).toBe(true);
  });

  it('PII fields present (travel report intentionally includes employee names per grill §PII)', () => {
    // Per grill-result §PII: travel report mirrors leave/reimbursement reports which show names.
    const row: TravelReportRow = SAMPLE_ROW;
    expect(row.fullName).toBe('Alice Smith');
    expect(row.employeeCode).toBe('EMP001');
  });
});

// ─── Export content type constants ────────────────────────────────────────────

describe('travel report — export format expectations', () => {
  it('CSV format produces non-empty string for non-empty rows', () => {
    const csv = buildTravelCsv([SAMPLE_ROW]);
    expect(csv.length).toBeGreaterThan(0);
    expect(csv).toContain('\n');
  });

  it('CSV format produces header + one data row for single input', () => {
    const csv = buildTravelCsv([SAMPLE_ROW]);
    const lines = csv.split('\n');
    expect(lines).toHaveLength(2);
  });
});
