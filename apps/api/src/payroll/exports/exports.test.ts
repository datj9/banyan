import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BCAGenerator } from '@/payroll/exports/bank.id.bca';
import { VietcombankGenerator } from '@/payroll/exports/bank.vn.vietcombank';
import { GenericCsvGenerator } from '@/payroll/exports/bank.generic';
import { generateJournal } from '@/payroll/exports/journal.csv';
import type { BankFileInput, JournalInput } from '@/payroll/exports/exports.types';

const FIXTURES = join(__dirname, '__fixtures__');

function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), 'utf-8').trimEnd();
}

const PAYER = { name: 'PT Example', number: '0000001', bankCode: 'BCA' };
const RUN_ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

// ─── BCA ──────────────────────────────────────────────────────────────────────

describe('BCAGenerator', () => {
  it('generates pipe-delimited file with name truncated at 35 chars', () => {
    const input: BankFileInput = {
      payRun: { id: RUN_ID, countryCode: 'ID', period: '2025-04' },
      payerAccount: PAYER,
      payslips: [
        {
          employeeCode: 'EMP001',
          employeeId: 'emp-1',
          employeeName: 'Budi Santoso',
          bankName: 'BCA',
          bankAccount: '123456789',
          netPay: 5000000,
          currency: 'IDR',
          description: '',
        },
        {
          employeeCode: 'EMP002',
          employeeId: 'emp-2',
          // 37 chars — truncated to 35 in output
          employeeName: 'Budi Santoso Wirawan Prasetyo Wahyudi',
          bankName: 'BCA',
          bankAccount: '987654321',
          netPay: 8000000,
          currency: 'IDR',
          description: '',
        },
      ],
    };

    const gen = new BCAGenerator();
    expect(gen.format).toBe('id-bca');
    expect(gen.countries).toContain('ID');

    const result = gen.generate(input);
    expect(result.filename).toBe(`bca-payroll-2025-04-${RUN_ID.substring(0, 8)}.txt`);
    expect(result.mimeType).toBe('text/plain');
    expect(Buffer.isBuffer(result.body)).toBe(true);

    const body = (result.body as Buffer).toString('latin1').trimEnd();
    expect(body).toBe(fixture('bca.txt'));
  });
});

// ─── Vietcombank ─────────────────────────────────────────────────────────────

describe('VietcombankGenerator', () => {
  it('generates UTF-8 CSV with Vietnamese names preserved', () => {
    const input: BankFileInput = {
      payRun: { id: RUN_ID, countryCode: 'VN', period: '2025-04' },
      payerAccount: PAYER,
      payslips: [
        {
          employeeCode: 'VN001',
          employeeId: 'emp-1',
          employeeName: 'Nguyễn Văn A',
          bankName: 'VCB',
          bankAccount: '1234567890',
          netPay: 5000000,
          currency: 'VND',
          description: '',
        },
        {
          employeeCode: 'VN002',
          employeeId: 'emp-2',
          employeeName: 'Trần Thị B',
          bankName: 'VCB',
          bankAccount: '0987654321',
          netPay: 8000000,
          currency: 'VND',
          description: '',
        },
      ],
    };

    const gen = new VietcombankGenerator();
    expect(gen.format).toBe('vn-vietcombank');
    expect(gen.countries).toContain('VN');

    const result = gen.generate(input);
    expect(result.filename).toBe(`vcb-payroll-2025-04-${RUN_ID.substring(0, 8)}.csv`);
    expect(typeof result.body).toBe('string');

    const body = (result.body as string).trimEnd();
    expect(body).toBe(fixture('vcb.csv'));
  });
});

// ─── Generic CSV ─────────────────────────────────────────────────────────────

describe('GenericCsvGenerator', () => {
  it('generates generic CSV valid for any country', () => {
    const input: BankFileInput = {
      payRun: { id: RUN_ID, countryCode: 'ID', period: '2025-04' },
      payerAccount: PAYER,
      payslips: [
        {
          employeeCode: 'EMP001',
          employeeId: 'emp-1',
          employeeName: 'Budi Santoso',
          bankName: 'BCA',
          bankAccount: '123456789',
          netPay: 5000000,
          currency: 'IDR',
          description: '',
        },
        {
          employeeCode: 'EMP002',
          employeeId: 'emp-2',
          employeeName: 'Nguyen Van A',
          bankName: 'VCB',
          bankAccount: '987654321',
          netPay: 8000000,
          currency: 'VND',
          description: '',
        },
      ],
    };

    const gen = new GenericCsvGenerator();
    expect(gen.format).toBe('generic-csv');
    expect(gen.countries).toContain('*');

    const result = gen.generate(input);
    expect(result.filename).toBe(`payroll-id-2025-04-${RUN_ID.substring(0, 8)}.csv`);
    expect(typeof result.body).toBe('string');

    const body = (result.body as string).trimEnd();
    expect(body).toBe(fixture('generic.csv'));
  });
});

// ─── Journal CSV ─────────────────────────────────────────────────────────────

describe('generateJournal', () => {
  it('produces 10 data rows for 1 employee with 4 deductions + 5 employer_costs', () => {
    const input: JournalInput = {
      payRun: { period: '2025-04' },
      payslips: [
        {
          employeeName: 'John Doe',
          gross: 10000000,
          netPay: 8000000,
          lines: [
            { componentCode: 'bpjs_health', kind: 'deduction', amount: 500000 },
            { componentCode: 'bpjs_work', kind: 'deduction', amount: 200000 },
            { componentCode: 'pension', kind: 'deduction', amount: 300000 },
            { componentCode: 'pph21', kind: 'deduction', amount: 1000000 },
            { componentCode: 'bpjs_health_co', kind: 'employer_cost', amount: 500000 },
            { componentCode: 'bpjs_work_co', kind: 'employer_cost', amount: 400000 },
            { componentCode: 'bpjs_pension_co', kind: 'employer_cost', amount: 300000 },
            { componentCode: 'bpjs_jkk', kind: 'employer_cost', amount: 100000 },
            { componentCode: 'bpjs_jkm', kind: 'employer_cost', amount: 50000 },
          ],
        },
      ],
    };

    const csv = generateJournal(input);
    const rows = csv.split('\n');
    // 1 header + 1 salary row + 4 deduction rows + 5 employer_cost rows = 11 lines
    expect(rows).toHaveLength(11);

    const dataRows = rows.slice(1); // exclude header
    expect(dataRows).toHaveLength(10);

    const body = csv.trimEnd();
    expect(body).toBe(fixture('journal.csv'));
  });
});
