import { describe, it, expect, beforeEach } from 'vitest';
import { LeaveBalanceReportService } from '@/reports/leave-balance-report.service';
import { sanitiseCsvCell } from '@/reports/leave-report.service';

// ─── Minimal DB mock ─────────────────────────────────────────────────────────

function makeSelectChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  const terminal = { limit: () => Promise.resolve(rows) };
  chain.from = () => chain;
  chain.innerJoin = () => chain;
  chain.leftJoin = () => chain;
  chain.where = () => chain;
  chain.orderBy = () => terminal;
  return chain;
}

function makeDb(rows: unknown[]) {
  return { select: () => makeSelectChain(rows) };
}

// ─── Fixtures ────────────────────────────────────────────────────────────────

const BASE_ROW = {
  employeeCode: 'EMP001',
  fullName: 'Alice Tan',
  country: 'ID',
  costCenterName: 'Engineering',
  leaveType: 'annual',
  year: 2026,
  accrued: '14.0',
  carriedIn: '2.0',
  used: '5.0',
};

// ─── LeaveBalanceReportService tests ─────────────────────────────────────────

describe('LeaveBalanceReportService', () => {
  let service: LeaveBalanceReportService;

  beforeEach(() => {
    service = new LeaveBalanceReportService(makeDb([BASE_ROW]) as never);
  });

  it('parses numeric string columns to numbers', async () => {
    const result = await service.query({ year: 2026 });
    const row = result.rows[0]!;
    expect(row.accrued).toBe(14);
    expect(row.carriedIn).toBe(2);
    expect(row.used).toBe(5);
  });

  it('computes available as accrued + carriedIn - used', async () => {
    const result = await service.query({});
    expect(result.rows[0]!.available).toBe(11); // 14 + 2 - 5
  });

  it('maps employee and costCenter fields correctly', async () => {
    const result = await service.query({});
    const row = result.rows[0]!;
    expect(row.employeeCode).toBe('EMP001');
    expect(row.fullName).toBe('Alice Tan');
    expect(row.country).toBe('ID');
    expect(row.costCenter).toBe('Engineering');
  });

  it('returns null costCenter when costCenterName is null', async () => {
    const svc = new LeaveBalanceReportService(
      makeDb([{ ...BASE_ROW, costCenterName: null }]) as never,
    );
    const result = await svc.query({});
    expect(result.rows[0]!.costCenter).toBeNull();
  });

  it('available can be negative when used exceeds accrued + carriedIn', async () => {
    const svc = new LeaveBalanceReportService(
      makeDb([{ ...BASE_ROW, accrued: '5.0', carriedIn: '0.0', used: '8.0' }]) as never,
    );
    const result = await svc.query({});
    expect(result.rows[0]!.available).toBe(-3);
  });

  it('hasMore is false when rows ≤ 5000', async () => {
    const result = await service.query({});
    expect(result.hasMore).toBe(false);
  });

  it('hasMore is true when DB returns 5001 rows', async () => {
    const manyRows = Array.from({ length: 5001 }, (_, i) => ({
      ...BASE_ROW,
      employeeCode: `EMP${i}`,
    }));
    const svc = new LeaveBalanceReportService(makeDb(manyRows) as never);
    const result = await svc.query({});
    expect(result.hasMore).toBe(true);
    expect(result.rows).toHaveLength(5000);
  });

  it('returns separate rows for each leave type per employee', async () => {
    const rows = [
      { ...BASE_ROW, leaveType: 'annual' },
      { ...BASE_ROW, leaveType: 'sick', accrued: '2.0', carriedIn: '0.0', used: '1.0' },
    ];
    const svc = new LeaveBalanceReportService(makeDb(rows) as never);
    const result = await svc.query({});
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]!.leaveType).toBe('annual');
    expect(result.rows[1]!.leaveType).toBe('sick');
    expect(result.rows[1]!.available).toBe(1); // 2 + 0 - 1
  });
});

// ─── buildCsv tests ───────────────────────────────────────────────────────────

describe('LeaveBalanceReportService.buildCsv', () => {
  const svc = new LeaveBalanceReportService({} as never);

  const SAMPLE_ROW = {
    employeeCode: 'EMP001',
    fullName: 'Alice Tan',
    country: 'ID',
    costCenter: 'Engineering',
    leaveType: 'annual',
    year: 2026,
    accrued: 14,
    carriedIn: 2,
    used: 5,
    available: 11,
  };

  it('includes correct header columns', () => {
    const header = svc.buildCsv([]).split('\n')[0];
    expect(header).toBe(
      'employeeCode,fullName,country,costCenter,leaveType,year,accrued,carriedIn,used,available',
    );
  });

  it('emits one data row per report row', () => {
    const csv = svc.buildCsv([SAMPLE_ROW]);
    expect(csv.split('\n')).toHaveLength(2); // header + 1 data
  });

  it('CSV data row has numeric fields', () => {
    const dataLine = svc.buildCsv([SAMPLE_ROW]).split('\n')[1]!;
    expect(dataLine).toContain(',14,');
    expect(dataLine).toContain(',2,');
    expect(dataLine).toContain(',5,');
    expect(dataLine).toContain(',11');
  });

  it('quotes names containing commas', () => {
    const csv = svc.buildCsv([{ ...SAMPLE_ROW, fullName: 'Doe, Jane' }]);
    expect(csv).toContain('"Doe, Jane"');
  });

  it('null costCenter renders as empty field', () => {
    const dataLine = svc.buildCsv([{ ...SAMPLE_ROW, costCenter: null }]).split('\n')[1]!;
    expect(dataLine).toContain(',,');
  });

  it('sanitises formula injection in fullName starting with =', () => {
    const dataLine = svc
      .buildCsv([{ ...SAMPLE_ROW, fullName: '=HYPERLINK("evil")' }])
      .split('\n')[1]!;
    // Cell is prefixed with ' to neutralise formula execution — raw = is no longer the first char
    expect(dataLine).toContain("'=HYPERLINK");
    // The CSV does NOT start with =HYPERLINK at the cell boundary (comma + = would trigger formula)
    expect(dataLine).not.toMatch(/,=HYPERLINK/);
  });

  it('sanitises formula injection starting with + via sanitiseCsvCell', () => {
    expect(sanitiseCsvCell('+SUM(A1)')).toBe("'+SUM(A1)");
  });

  it('sanitises formula injection starting with - via sanitiseCsvCell', () => {
    expect(sanitiseCsvCell('-1+2')).toBe("'-1+2");
  });

  it('sanitises formula injection starting with @ via sanitiseCsvCell', () => {
    expect(sanitiseCsvCell('@SUM(1)')).toBe("'@SUM(1)");
  });

  it('does not alter safe positive numeric fields', () => {
    expect(sanitiseCsvCell(14)).toBe('14');
    expect(sanitiseCsvCell(0)).toBe('0');
  });

  it('sanitises negative numbers to prevent formula injection', () => {
    // "-3" starts with "-" → prepend quote to be safe
    expect(sanitiseCsvCell(-3)).toBe("'-3");
  });
});
