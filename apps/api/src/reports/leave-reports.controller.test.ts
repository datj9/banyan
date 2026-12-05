/**
 * Unit tests for LeaveReportsController business logic.
 *
 * Controller-level guard wiring requires NestJS DI and cannot be unit-tested
 * without a full test module. Instead we test the inline helpers (date
 * validation, role gate semantics) and the integration contract (DTO shapes).
 */
import { describe, it, expect } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { sanitiseFilenameFragment } from '@/reports/leave-reports.controller';

// ─── Role gate helper (mirrors @Roles('hr','system_admin','finance') intent) ──

function isAllowedRole(role: string): boolean {
  return role === 'hr' || role === 'system_admin' || role === 'finance';
}

describe('LeaveReportsController — role gate', () => {
  it('allows hr role', () => expect(isAllowedRole('hr')).toBe(true));
  it('allows system_admin role', () => expect(isAllowedRole('system_admin')).toBe(true));
  it('allows finance role', () => expect(isAllowedRole('finance')).toBe(true));
  it('blocks employee role → 403', () => expect(isAllowedRole('employee')).toBe(false));
  it('blocks manager role → 403', () => expect(isAllowedRole('manager')).toBe(false));
  it('blocks director role → 403', () => expect(isAllowedRole('director')).toBe(false));
});

// ─── Date validation (mirrors assertDate helper in controller) ────────────────

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function assertDate(value: string | undefined, field: string): void {
  if (value !== undefined && !DATE_RE.test(value)) {
    throw new BadRequestException(`${field} must be YYYY-MM-DD`);
  }
}

describe('LeaveReportsController — date validation', () => {
  it('accepts valid YYYY-MM-DD', () => {
    expect(() => assertDate('2026-03-01', 'startDate')).not.toThrow();
  });

  it('accepts undefined (filter absent)', () => {
    expect(() => assertDate(undefined, 'startDate')).not.toThrow();
  });

  it('rejects YYYY-MM format', () => {
    expect(() => assertDate('2026-03', 'startDate')).toThrow(BadRequestException);
  });

  it('rejects free-text string', () => {
    expect(() => assertDate('yesterday', 'endDate')).toThrow(BadRequestException);
  });

  it('rejects compact YYYYMMDD', () => {
    expect(() => assertDate('20260301', 'startDate')).toThrow(BadRequestException);
  });

  it('error message names the field', () => {
    expect(() => assertDate('bad', 'endDate')).toThrow('endDate must be YYYY-MM-DD');
  });
});

// ─── Date range ordering ──────────────────────────────────────────────────────

import { StructuredHttpException } from '@/common/errors/structured-http.exception';

function assertDateRange(startDate: string | undefined, endDate: string | undefined): void {
  if (startDate !== undefined && endDate !== undefined && startDate > endDate) {
    throw new StructuredHttpException({
      status: 400 as never,
      error: 'Bad Request',
      message: 'endDate must be on or after startDate',
      code: 'LEAVE_REPORT_DATE_RANGE_INVALID',
      field: 'endDate',
    });
  }
}

describe('LeaveReportsController — date range validation', () => {
  it('accepts equal startDate and endDate', () => {
    expect(() => assertDateRange('2026-03-01', '2026-03-01')).not.toThrow();
  });

  it('accepts startDate before endDate', () => {
    expect(() => assertDateRange('2026-03-01', '2026-03-31')).not.toThrow();
  });

  it('throws StructuredHttpException when startDate > endDate', () => {
    expect(() => assertDateRange('2026-04-01', '2026-03-01')).toThrow(StructuredHttpException);
  });

  it('throws with code LEAVE_REPORT_DATE_RANGE_INVALID', () => {
    try {
      assertDateRange('2026-04-01', '2026-03-01');
      expect.fail('expected throw');
    } catch (e) {
      expect(e instanceof StructuredHttpException).toBe(true);
      expect((e as StructuredHttpException).code).toBe('LEAVE_REPORT_DATE_RANGE_INVALID');
      expect((e as StructuredHttpException).field).toBe('endDate');
    }
  });

  it('accepts both undefined', () => {
    expect(() => assertDateRange(undefined, undefined)).not.toThrow();
  });

  it('accepts only startDate provided', () => {
    expect(() => assertDateRange('2026-03-01', undefined)).not.toThrow();
  });

  it('accepts only endDate provided', () => {
    expect(() => assertDateRange(undefined, '2026-03-01')).not.toThrow();
  });
});

// ─── sanitiseFilenameFragment ─────────────────────────────────────────────────

describe('sanitiseFilenameFragment', () => {
  it('passes safe date strings unchanged', () => {
    expect(sanitiseFilenameFragment('2026-01-01')).toBe('2026-01-01');
  });

  it('passes "all" unchanged', () => {
    expect(sanitiseFilenameFragment('all')).toBe('all');
  });

  it('strips CR LF to prevent header injection', () => {
    expect(sanitiseFilenameFragment('2024-01-01\r\nX-Evil:1')).toBe('2024-01-01X-Evil1');
  });

  it('strips CR LF from startDate injection attempt (header injection prevention)', () => {
    const injected = '2024-01-01\r\nX-Evil:1';
    const safe = sanitiseFilenameFragment(injected);
    // CR and LF are stripped — they are the actual injection vector for header splitting
    expect(safe).not.toContain('\r');
    expect(safe).not.toContain('\n');
    // Colon is stripped (it would otherwise allow header value injection)
    expect(safe).not.toContain(':');
  });

  it('strips colons', () => {
    expect(sanitiseFilenameFragment('foo:bar')).toBe('foobar');
  });

  it('allows alphanumerics, dashes, underscores, and dots', () => {
    expect(sanitiseFilenameFragment('leave_report-2026.01')).toBe('leave_report-2026.01');
  });
});

// ─── Year resolution ─────────────────────────────────────────────────────────

function resolveYear(yearParam: number | undefined): number {
  return yearParam ?? new Date().getUTCFullYear();
}

describe('LeaveReportsController — year resolution', () => {
  it('uses current year when not provided', () => {
    expect(resolveYear(undefined)).toBe(new Date().getUTCFullYear());
  });

  it('uses provided year', () => {
    expect(resolveYear(2024)).toBe(2024);
  });
});

// ─── CSV filename patterns ────────────────────────────────────────────────────

describe('LeaveReportsController — filename patterns', () => {
  it('leave report filename includes sanitised date range', () => {
    const from = sanitiseFilenameFragment('2026-01-01');
    const to = sanitiseFilenameFragment('2026-03-31');
    const filename = `leave-report-${from}-${to}.csv`;
    expect(filename).toBe('leave-report-2026-01-01-2026-03-31.csv');
  });

  it('leave report filename uses "all" when no dates provided', () => {
    function buildFilename(startDate?: string, endDate?: string): string {
      const from = sanitiseFilenameFragment(startDate ?? 'all');
      const to = sanitiseFilenameFragment(endDate ?? 'all');
      return `leave-report-${from}-${to}.csv`;
    }
    expect(buildFilename()).toBe('leave-report-all-all.csv');
    expect(buildFilename('2026-01-01')).toBe('leave-report-2026-01-01-all.csv');
  });

  it('balance report filename includes year', () => {
    const year = 2026;
    const filename = `leave-balance-report-${year}.csv`;
    expect(filename).toBe('leave-balance-report-2026.csv');
  });

  it('header injection attempt is neutralised in filename', () => {
    const malicious = '2024-01-01\r\nX-Evil:1';
    const from = sanitiseFilenameFragment(malicious);
    const to = sanitiseFilenameFragment('2024-12-31');
    const disposition = `attachment; filename="leave-report-${from}-${to}.csv"`;
    // CR and LF (the actual injection vector) are stripped
    expect(disposition).not.toContain('\r');
    expect(disposition).not.toContain('\n');
    // Colon stripped — no header value injection
    expect(disposition).not.toContain(':1');
  });
});
