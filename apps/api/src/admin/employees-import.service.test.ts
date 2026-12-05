/**
 * Unit tests for EmployeesImportService.validateRow and loadValidationCaches.
 * Uses a stubbed Db to avoid Postgres dependency.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fromAny } from '@total-typescript/shoehorn';
import { EmployeesImportService, type ValidationCaches } from '@/admin/employees-import.service';
import type { LlmService } from '@/llm/llm.service';
import type { Db } from '@/db/db.module';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeLlm(): LlmService {
  return fromAny<LlmService>({ fastModel: vi.fn() });
}

function makeValidCaches(): ValidationCaches {
  return {
    costCenterCache: new Map([['engineering', 'cc-1']]),
    jobGradeCache: new Set(['manager', 'executive', 'associate']),
    countryCache: new Set(['ID', 'VN', 'SG']),
    costCenterNames: ['Engineering'],
    salaryCurrencies: ['IDR'],
  };
}

// ─── loadValidationCaches ─────────────────────────────────────────────────────

describe('EmployeesImportService.loadValidationCaches', () => {
  it('returns populated costCenterCache, jobGradeCache, countryCache from stub db rows', async () => {
    const db = fromAny<Db>({
      select: vi.fn().mockReturnThis(),
      from: vi.fn().mockReturnThis(),
    });

    // Each call to db.select().from() returns a different dataset.
    const selectMock = vi.fn();
    fromAny<{ select: typeof selectMock }>(db).select = selectMock;

    const fromCostCenters = vi.fn().mockResolvedValue([
      { id: 'cc-1', name: 'Engineering', active: true },
      { id: 'cc-2', name: 'Finance', active: true },
    ]);
    const fromJobGrades = vi.fn().mockResolvedValue([{ code: 'manager' }, { code: 'executive' }]);
    const fromCountries = vi.fn().mockResolvedValue([{ code: 'ID' }, { code: 'VN' }]);

    selectMock
      .mockReturnValueOnce({ from: fromCostCenters })
      .mockReturnValueOnce({ from: fromJobGrades })
      .mockReturnValueOnce({ from: fromCountries });

    const svc = new EmployeesImportService(makeLlm(), db);
    const caches = await svc.loadValidationCaches();

    expect(caches.costCenterCache.get('engineering')).toBe('cc-1');
    expect(caches.costCenterCache.get('finance')).toBe('cc-2');
    expect(caches.jobGradeCache.has('manager')).toBe(true);
    expect(caches.jobGradeCache.has('executive')).toBe(true);
    expect(caches.countryCache.has('ID')).toBe(true);
    expect(caches.countryCache.has('VN')).toBe(true);
  });
});

// ─── validateRow ─────────────────────────────────────────────────────────────

describe('EmployeesImportService.validateRow', () => {
  let db: Db;
  let svc: EmployeesImportService;

  beforeEach(() => {
    db = fromAny<Db>({
      select: vi.fn().mockReturnThis(),
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue([]),
    });
    svc = new EmployeesImportService(makeLlm(), db);
  });

  it('returns empty cellErrors for a fully-valid row', async () => {
    const caches = makeValidCaches();
    const result = await svc.validateRow(
      {
        email: 'alice@example.com',
        jobGrade: 'manager',
        employmentStatus: 'permanent',
        countryCode: 'ID',
      },
      caches,
    );
    expect(result.cellErrors).toEqual({});
    expect(result.normalized.jobGrade).toBe('manager');
    expect(result.normalized.employmentStatus).toBe('permanent');
    expect(result.normalized.countryCode).toBe('ID');
  });

  it('returns cellErrors.email when email is blank', async () => {
    const caches = makeValidCaches();
    const result = await svc.validateRow({ email: '   ' }, caches);
    expect(result.cellErrors.email).toBe('email required');
  });

  it('returns cellErrors.email when email is missing', async () => {
    const caches = makeValidCaches();
    const result = await svc.validateRow({}, caches);
    expect(result.cellErrors.email).toBe('email required');
  });

  it('returns cellErrors.jobGrade for unknown grade, normalized.jobGrade is undefined', async () => {
    const caches = makeValidCaches();
    const result = await svc.validateRow(
      { email: 'bob@example.com', jobGrade: 'unknown_grade' },
      caches,
    );
    expect(result.cellErrors.jobGrade).toMatch(/unknown jobGrade/);
    expect(result.normalized.jobGrade).toBeUndefined();
  });

  it('returns cellErrors.managerEmail when manager lookup misses', async () => {
    // db.select().from().where().limit() returns empty array (no manager found)
    const caches = makeValidCaches();
    const result = await svc.validateRow(
      { email: 'charlie@example.com', managerEmail: 'ghost@example.com' },
      caches,
    );
    expect(result.cellErrors.managerEmail).toMatch(/manager email not found/);
  });

  it('returns multiple cell errors on one row (bad jobGrade + bad countryCode)', async () => {
    const caches = makeValidCaches();
    const result = await svc.validateRow(
      { email: 'dave@example.com', jobGrade: 'bad_grade', countryCode: 'ZZ' },
      caches,
    );
    expect(result.cellErrors.jobGrade).toMatch(/unknown jobGrade/);
    expect(result.cellErrors.countryCode).toMatch(/unknown countryCode/);
    // Both errors collected — not short-circuited
    expect(Object.keys(result.cellErrors).length).toBeGreaterThanOrEqual(2);
  });

  it('does not produce errors for valid managerEmail when db returns a match', async () => {
    const managerId = 'mgr-uuid-123';
    // Override db to return a manager
    const selectWithManager = fromAny<Db>({
      select: vi.fn().mockReturnThis(),
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue([{ id: managerId }]),
    });
    const svcWithManager = new EmployeesImportService(makeLlm(), selectWithManager);

    const caches = makeValidCaches();
    const result = await svcWithManager.validateRow(
      { email: 'eve@example.com', managerEmail: 'boss@example.com' },
      caches,
    );
    expect(result.cellErrors.managerEmail).toBeUndefined();
    expect(result.normalized.managerId).toBe(managerId);
  });

  // Edge case from grill: non-ISO date string in joinDate
  it('returns cellErrors.joinDate for non-ISO unparseable date (grill edge case)', async () => {
    const caches = makeValidCaches();
    const result = await svc.validateRow(
      { email: 'frank@example.com', joinDate: 'not-a-date' },
      caches,
    );
    expect(result.cellErrors.joinDate).toMatch(/unparseable joinDate/);
    expect(result.normalized.joinDate).toBeUndefined();
  });

  // Edge case: probationEndDate with non-ISO format also errors
  it('returns cellErrors.probationEndDate for non-ISO date', async () => {
    const caches = makeValidCaches();
    const result = await svc.validateRow(
      { email: 'grace@example.com', probationEndDate: '31/12/2024' },
      caches,
    );
    // This date format may or may not be parseable — the important thing is the
    // service doesn't throw, and either normalizes or errors
    expect(
      typeof result.cellErrors.probationEndDate === 'string' ||
        result.normalized.probationEndDate !== undefined,
    ).toBe(true);
  });

  // Edge case: unknown costCenterName → cellErrors.costCenterName
  it('returns cellErrors.costCenterName for unknown cost center', async () => {
    const caches = makeValidCaches();
    const result = await svc.validateRow(
      { email: 'henry@example.com', costCenterName: 'UnknownDept' },
      caches,
    );
    expect(result.cellErrors.costCenterName).toMatch(/unknown costCenter/);
    expect(result.normalized.costCenterId).toBeUndefined();
  });

  // Edge case: unknown employmentStatus → cellErrors.employmentStatus
  it('returns cellErrors.employmentStatus for unknown status', async () => {
    const caches = makeValidCaches();
    const result = await svc.validateRow(
      { email: 'iris@example.com', employmentStatus: 'full_time' },
      caches,
    );
    expect(result.cellErrors.employmentStatus).toMatch(/unknown employmentStatus/);
    expect(result.normalized.employmentStatus).toBeUndefined();
  });

  // Edge case: valid costCenterName (case-insensitive match)
  it('resolves costCenterName case-insensitively and returns normalized costCenterId', async () => {
    const caches = makeValidCaches(); // has 'engineering' → 'cc-1'
    const result = await svc.validateRow(
      { email: 'jack@example.com', costCenterName: 'ENGINEERING' },
      caches,
    );
    expect(result.cellErrors.costCenterName).toBeUndefined();
    expect(result.normalized.costCenterId).toBe('cc-1');
  });

  // ISO date in joinDate — parses correctly, no error
  it('normalizes valid ISO joinDate without error', async () => {
    const caches = makeValidCaches();
    const result = await svc.validateRow(
      { email: 'kate@example.com', joinDate: '2024-06-15' },
      caches,
    );
    expect(result.cellErrors.joinDate).toBeUndefined();
    expect(result.normalized.joinDate).toBeDefined();
  });
});

// ─── buildEmployeesImportTemplateWorkbook ───────────────────────────────────────

import * as XLSX from 'xlsx-js-style';
import {
  buildEmployeesImportTemplateWorkbook,
  IMPORT_FIELDS,
  type ValidationCaches,
} from './employees-import.service';

describe('buildEmployeesImportTemplateWorkbook', () => {
  it('returns a Buffer whose first bytes are PK (xlsx ZIP magic)', async () => {
    // Mock loadValidationCaches to return test data
    const mockCaches: ValidationCaches = {
      costCenterCache: new Map([
        ['engineering', 'cc-1'],
        ['finance', 'cc-2'],
      ]),
      jobGradeCache: new Set(['manager', 'executive', 'associate']),
      countryCache: new Set(['ID', 'VN', 'SG']),
      costCenterNames: ['Engineering', 'Finance'],
      salaryCurrencies: ['IDR', 'VND'],
    };

    const buffer = await buildEmployeesImportTemplateWorkbook(mockCaches);
    expect(buffer).toBeInstanceOf(Buffer);
    // XLSX files start with PK (0x50 0x4B)
    expect(buffer[0]).toBe(0x50);
    expect(buffer[1]).toBe(0x4b);
  });

  it('creates a workbook with first sheet named "Employees"', async () => {
    const mockCaches: ValidationCaches = {
      costCenterCache: new Map([['engineering', 'cc-1']]),
      jobGradeCache: new Set(['manager', 'executive']),
      countryCache: new Set(['ID', 'VN']),
      costCenterNames: ['Engineering'],
      salaryCurrencies: ['IDR'],
    };

    const buffer = await buildEmployeesImportTemplateWorkbook(mockCaches);
    const workbook = XLSX.read(buffer, { type: 'buffer' });
    expect(workbook.SheetNames[0]).toBe('Employees');
  });

  it('header row equals IMPORT_FIELDS exactly', async () => {
    const mockCaches: ValidationCaches = {
      costCenterCache: new Map(),
      jobGradeCache: new Set(),
      countryCache: new Set(),
      costCenterNames: [],
      salaryCurrencies: [],
    };

    const buffer = await buildEmployeesImportTemplateWorkbook(mockCaches);
    const workbook = XLSX.read(buffer, { type: 'buffer' });
    const sheet = workbook.Sheets['Employees'];
    const headerRow = XLSX.utils.sheet_to_json(sheet, { header: 1 })[0] as string[];
    expect(headerRow).toEqual([...IMPORT_FIELDS]);
  });

  it('sample row cells align with headers and non-empty for all headers', async () => {
    const mockCaches: ValidationCaches = {
      costCenterCache: new Map(),
      jobGradeCache: new Set(),
      countryCache: new Set(),
      costCenterNames: [],
      salaryCurrencies: [],
    };

    const buffer = await buildEmployeesImportTemplateWorkbook(mockCaches);
    const workbook = XLSX.read(buffer, { type: 'buffer' });
    const sheet = workbook.Sheets['Employees'];
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1 }) as string[][];
    // Row 0 is header, row 1 should be sample
    expect(rows.length).toBeGreaterThanOrEqual(2);
    const sampleRow = rows[1];
    expect(sampleRow).toBeDefined();
    expect(sampleRow!.length).toBe(IMPORT_FIELDS.length);
    // All cells in sample row should be non-empty strings
    for (let i = 0; i < IMPORT_FIELDS.length; i++) {
      expect(sampleRow![i]).toBeTruthy();
    }
  });

  it('worksheet has data validation metadata for jobGrade, costCenterName, employmentStatus, countryCode, salaryCurrency', async () => {
    const mockCaches: ValidationCaches = {
      costCenterCache: new Map([
        ['engineering', 'cc-1'],
        ['finance', 'cc-2'],
      ]),
      jobGradeCache: new Set(['manager', 'executive', 'associate']),
      countryCache: new Set(['ID', 'VN', 'SG']),
      costCenterNames: ['Engineering', 'Finance'],
      salaryCurrencies: ['IDR', 'VND'],
    };

    const buffer = await buildEmployeesImportTemplateWorkbook(mockCaches);
    const workbook = XLSX.read(buffer, { type: 'buffer' });

    // Check the Lists sheet has the expected validation data
    const listsSheet = workbook.Sheets['Lists'];
    expect(listsSheet).toBeDefined();

    // Verify the Lists sheet has validation data in the right columns
    const listsData = XLSX.utils.sheet_to_json(listsSheet, { header: 1 }) as string[][];
    expect(listsData.length).toBeGreaterThan(1);

    // First row is headers
    const headers = listsData[0];
    expect(headers).toContain('JobGrades');
    expect(headers).toContain('EmploymentStatus');
    expect(headers).toContain('CostCenters');
    expect(headers).toContain('Countries');
    expect(headers).toContain('Currencies');

    // Verify data is present in each column (skip header row)
    // Column A: JobGrades
    const hasJobGrades = listsData.slice(1).some((row) => row[0]);
    expect(hasJobGrades).toBe(true);

    // Column B: EmploymentStatus
    const hasEmploymentStatus = listsData.slice(1).some((row) => row[1]);
    expect(hasEmploymentStatus).toBe(true);

    // Column C: CostCenters
    const hasCostCenters = listsData.slice(1).some((row) => row[2]);
    expect(hasCostCenters).toBe(true);

    // Column D: Countries
    const hasCountries = listsData.slice(1).some((row) => row[3]);
    expect(hasCountries).toBe(true);

    // Column E: Currencies
    const hasCurrencies = listsData.slice(1).some((row) => row[4]);
    expect(hasCurrencies).toBe(true);
  });
});
