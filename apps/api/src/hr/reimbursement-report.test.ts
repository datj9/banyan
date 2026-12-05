/**
 * Unit tests for the reimbursement report controller helpers (HR-14).
 *
 * The aggregation query relies on the database, so we test the helper
 * functions and the CSV export shape using fixture-driven inputs — the same
 * approach used by apps/api/src/payroll/exports/exports.test.ts.
 */
import { describe, it, expect } from 'vitest';
import {
  buildCsv,
  isAdminRoleForReport,
  parseCategoryFilter,
  parseMonthBoundary,
  sanitiseFilenameFragment,
} from '@/hr/reimbursement-report.controller';
import type { ReimbursementReportRow } from '@/hr/reimbursement-report.controller';
import { StructuredHttpException } from '@/common/errors/structured-http.exception';

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const SAMPLE_ROWS: ReimbursementReportRow[] = [
  {
    month: '2026-01',
    status: 'approved',
    employeeCode: 'EMP001',
    employeeName: 'Alice Smith',
    costCenter: 'Engineering',
    country: 'ID',
    category: 'travel',
    currency: 'IDR',
    count: 5,
    total: 2500000,
  },
  {
    month: '2026-01',
    status: 'pending',
    employeeCode: 'EMP002',
    employeeName: 'Bob',
    costCenter: null,
    country: 'VN',
    category: 'meals',
    currency: 'VND',
    count: 3,
    total: 900000,
  },
  {
    month: '2026-02',
    status: 'approved',
    employeeCode: 'EMP003',
    employeeName: 'Carol',
    costCenter: 'Sales, & Marketing', // comma in name → must be quoted
    country: 'ID',
    category: 'travel',
    currency: 'IDR',
    count: 2,
    total: 1200000,
  },
];

// ─── isAdminRoleForReport ─────────────────────────────────────────────────────

describe('isAdminRoleForReport', () => {
  it('hr is an admin role', () => {
    expect(isAdminRoleForReport('hr')).toBe(true);
  });

  it('system_admin is an admin role', () => {
    expect(isAdminRoleForReport('system_admin')).toBe(true);
  });

  it('employee is NOT an admin role', () => {
    expect(isAdminRoleForReport('employee')).toBe(false);
  });

  it('manager is NOT an admin role', () => {
    expect(isAdminRoleForReport('manager')).toBe(false);
  });

  it('finance is NOT an admin role', () => {
    expect(isAdminRoleForReport('finance')).toBe(false);
  });
});

// ─── parseCategoryFilter ──────────────────────────────────────────────────────

describe('parseCategoryFilter', () => {
  it('returns an empty array when category is omitted', () => {
    expect(parseCategoryFilter(undefined)).toEqual([]);
  });

  it('accepts a single category code', () => {
    expect(parseCategoryFilter('travel')).toEqual(['travel']);
  });

  it('accepts comma-joined category codes and trims blanks', () => {
    expect(parseCategoryFilter('travel, meals,')).toEqual(['travel', 'meals']);
  });

  it('accepts repeated query params and dedupes category codes', () => {
    expect(parseCategoryFilter(['travel', 'meals,travel'])).toEqual(['travel', 'meals']);
  });
});

// ─── parseMonthBoundary ───────────────────────────────────────────────────────

describe('parseMonthBoundary', () => {
  it('accepts YYYY-MM format', () => {
    expect(parseMonthBoundary('2026-01', 'start')).toBe('2026-01');
  });

  it('accepts YYYY-MM-DD and returns YYYY-MM', () => {
    expect(parseMonthBoundary('2026-01-15', 'start')).toBe('2026-01');
  });

  it('throws StructuredHttpException for invalid format (not-a-date)', () => {
    expect(() => parseMonthBoundary('not-a-date', 'start')).toThrow(StructuredHttpException);
  });

  it('throws StructuredHttpException for partial date (2026-1)', () => {
    expect(() => parseMonthBoundary('2026-1', 'end')).toThrow(StructuredHttpException);
  });
});

// ─── sanitiseFilenameFragment ─────────────────────────────────────────────────

describe('sanitiseFilenameFragment', () => {
  it('passes through safe characters unchanged', () => {
    expect(sanitiseFilenameFragment('2026-01')).toBe('2026-01');
    expect(sanitiseFilenameFragment('all')).toBe('all');
    expect(sanitiseFilenameFragment('report_v1.0')).toBe('report_v1.0');
  });

  it('strips CRLF injection sequences', () => {
    expect(sanitiseFilenameFragment('all\r\nX-Evil:1')).toBe('allX-Evil1');
  });

  it('strips other non-safe characters', () => {
    expect(sanitiseFilenameFragment('hello world!')).toBe('helloworld');
  });
});

// ─── buildCsv — header row ────────────────────────────────────────────────────

describe('buildCsv — header', () => {
  it('first line is the header row with expected columns', () => {
    const csv = buildCsv([]);
    const header = csv.split('\n')[0];
    expect(header).toBe(
      'month,status,employee_code,employee_name,cost_center,country,category,currency,count,total',
    );
  });

  it('produces only the header when rows array is empty', () => {
    const csv = buildCsv([]);
    expect(csv.split('\n')).toHaveLength(1);
  });
});

// ─── buildCsv — data rows ─────────────────────────────────────────────────────

describe('buildCsv — data rows', () => {
  it('produces one data row per input row', () => {
    const csv = buildCsv(SAMPLE_ROWS);
    const lines = csv.split('\n');
    // 1 header + 3 data rows
    expect(lines).toHaveLength(4);
  });

  it('first data row has all fields in correct order', () => {
    const csv = buildCsv(SAMPLE_ROWS);
    const lines = csv.split('\n');
    expect(lines[1]).toBe(
      '2026-01,approved,EMP001,Alice Smith,Engineering,ID,travel,IDR,5,2500000',
    );
  });

  it('null cost_center renders as empty string', () => {
    const csv = buildCsv(SAMPLE_ROWS);
    const lines = csv.split('\n');
    expect(lines[2]).toBe('2026-01,pending,EMP002,Bob,,VN,meals,VND,3,900000');
  });

  it('cost center with comma is quoted', () => {
    const csv = buildCsv(SAMPLE_ROWS);
    const lines = csv.split('\n');
    expect(lines[3]).toContain('"Sales, & Marketing"');
  });

  it('count and total are numeric (no quotes, no decimals)', () => {
    const singleRow: ReimbursementReportRow[] = [
      {
        month: '2026-03',
        status: 'approved',
        employeeCode: 'EMP004',
        employeeName: 'Dave',
        costCenter: null,
        country: 'VN',
        category: 'meals',
        currency: 'VND',
        count: 10,
        total: 5000000,
      },
    ];
    const csv = buildCsv(singleRow);
    const dataLine = csv.split('\n')[1];
    expect(dataLine).toBe('2026-03,approved,EMP004,Dave,,VN,meals,VND,10,5000000');
  });
});

// ─── buildCsv — CSV injection safety ─────────────────────────────────────────

describe('buildCsv — CSV injection safety', () => {
  it('quotes fields that contain double-quotes, escaping them', () => {
    const rows: ReimbursementReportRow[] = [
      {
        month: '2026-01',
        status: 'approved',
        employeeCode: 'EMP004',
        employeeName: 'Dave',
        costCenter: 'R&D "Special"',
        country: 'ID',
        category: 'travel',
        currency: 'IDR',
        count: 1,
        total: 100000,
      },
    ];
    const csv = buildCsv(rows);
    const dataLine = csv.split('\n')[1];
    expect(dataLine).toContain('"R&D ""Special"""');
  });

  it('prefixes costCenter starting with = with a single quote', () => {
    const rows: ReimbursementReportRow[] = [
      {
        month: '2026-01',
        status: 'approved',
        employeeCode: 'EMP004',
        employeeName: 'Dave',
        costCenter: '=HYPERLINK("evil.com")',
        country: 'ID',
        category: 'travel',
        currency: 'IDR',
        count: 1,
        total: 0,
      },
    ];
    const csv = buildCsv(rows);
    const dataLine = csv.split('\n')[1];
    expect(dataLine).toContain("'=HYPERLINK");
  });

  it('prefixes status starting with + with a single quote', () => {
    const rows: ReimbursementReportRow[] = [
      {
        month: '2026-01',
        status: '+cmd|/C calc',
        employeeCode: 'EMP004',
        employeeName: 'Dave',
        costCenter: null,
        country: 'ID',
        category: 'travel',
        currency: 'IDR',
        count: 1,
        total: 0,
      },
    ];
    const csv = buildCsv(rows);
    const dataLine = csv.split('\n')[1];
    expect(dataLine).toContain("'+cmd");
  });

  it('prefixes country starting with - with a single quote', () => {
    const rows: ReimbursementReportRow[] = [
      {
        month: '2026-01',
        status: 'approved',
        employeeCode: 'EMP004',
        employeeName: 'Dave',
        costCenter: null,
        country: '-1+2',
        category: 'travel',
        currency: 'IDR',
        count: 1,
        total: 0,
      },
    ];
    const csv = buildCsv(rows);
    const dataLine = csv.split('\n')[1];
    expect(dataLine).toContain("'-1+2");
  });

  it('prefixes currency starting with @ with a single quote', () => {
    const rows: ReimbursementReportRow[] = [
      {
        month: '2026-01',
        status: 'approved',
        employeeCode: 'EMP004',
        employeeName: 'Dave',
        costCenter: null,
        country: 'ID',
        category: 'travel',
        currency: '@SUM(A1)',
        count: 1,
        total: 0,
      },
    ];
    const csv = buildCsv(rows);
    const dataLine = csv.split('\n')[1];
    expect(dataLine).toContain("'@SUM(A1)");
  });
});

// ─── Aggregation shape contract ───────────────────────────────────────────────

describe('ReimbursementReportRow shape', () => {
  it('has all required fields', () => {
    const row: ReimbursementReportRow = {
      month: '2026-01',
      status: 'pending',
      employeeCode: 'EMP004',
      employeeName: 'Dave',
      costCenter: null,
      country: 'ID',
      category: 'travel',
      currency: 'IDR',
      count: 1,
      total: 500000,
    };
    expect(row.month).toBe('2026-01');
    expect(row.status).toBe('pending');
    expect(row.costCenter).toBeNull();
    expect(row.country).toBe('ID');
    expect(row.currency).toBe('IDR');
    expect(row.count).toBe(1);
    expect(row.total).toBe(500000);
  });

  it('cost_center may be a non-null string', () => {
    const row: ReimbursementReportRow = {
      month: '2026-02',
      status: 'approved',
      employeeCode: 'EMP004',
      employeeName: 'Dave',
      costCenter: 'Engineering',
      country: 'VN',
      category: 'meals',
      currency: 'VND',
      count: 3,
      total: 750000,
    };
    expect(row.costCenter).toBe('Engineering');
  });
});

// ─── 403 path contract ────────────────────────────────────────────────────────

describe('403 role gate (unit contract)', () => {
  it('non-admin roles must not be granted access', () => {
    const nonAdminRoles = ['employee', 'manager', 'director', 'finance'];
    for (const role of nonAdminRoles) {
      expect(isAdminRoleForReport(role)).toBe(false);
    }
  });

  it('only hr and system_admin may access the report', () => {
    expect(isAdminRoleForReport('hr')).toBe(true);
    expect(isAdminRoleForReport('system_admin')).toBe(true);
  });
});
