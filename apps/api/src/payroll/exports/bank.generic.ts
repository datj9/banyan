import type { BankFileGenerator, BankFileInput } from '@/payroll/exports/exports.types';

function csvEscape(s: string): string {
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

// Generic CSV: UTF-8, valid for all countries ('*' wildcard).
// Header: employee_code,employee_name,bank_name,bank_account,currency,amount,memo
export class GenericCsvGenerator implements BankFileGenerator {
  readonly format = 'generic-csv';
  readonly countries = ['*'] as const;

  generate(input: BankFileInput): { filename: string; mimeType: string; body: string } {
    const memo = `Salary ${input.payRun.period}`;
    const rows = ['employee_code,employee_name,bank_name,bank_account,currency,amount,memo'];
    input.payslips.forEach((p) => {
      rows.push(
        [
          csvEscape(p.employeeCode),
          csvEscape(p.employeeName),
          csvEscape(p.bankName),
          csvEscape(p.bankAccount),
          csvEscape(p.currency),
          String(Math.round(p.netPay)),
          csvEscape(memo),
        ].join(','),
      );
    });

    const runId8 = input.payRun.id.substring(0, 8);
    const country = input.payRun.countryCode.toLowerCase();
    const filename = `payroll-${country}-${input.payRun.period}-${runId8}.csv`;
    return {
      filename,
      mimeType: 'text/csv; charset=utf-8',
      body: rows.join('\n'),
    };
  }
}
