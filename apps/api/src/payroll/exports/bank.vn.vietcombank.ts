import type { BankFileGenerator, BankFileInput } from '@/payroll/exports/exports.types';

function csvEscape(s: string): string {
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

// Vietcombank Bulk Salary: UTF-8 CSV with header.
// Header: STT,AccountNo,AccountName,Amount,Description
// Description: "Luong thang MM/YYYY"
export class VietcombankGenerator implements BankFileGenerator {
  readonly format = 'vn-vietcombank';
  readonly countries = ['VN'] as const;

  generate(input: BankFileInput): { filename: string; mimeType: string; body: string } {
    const [year, month] = input.payRun.period.split('-') as [string, string];
    const description = `Luong thang ${month}/${year}`;

    const rows = ['STT,AccountNo,AccountName,Amount,Description'];
    input.payslips.forEach((p, i) => {
      rows.push(
        [
          String(i + 1),
          csvEscape(p.bankAccount),
          csvEscape(p.employeeName),
          String(Math.round(p.netPay)),
          csvEscape(description),
        ].join(','),
      );
    });

    const runId8 = input.payRun.id.substring(0, 8);
    const filename = `vcb-payroll-${input.payRun.period}-${runId8}.csv`;
    return {
      filename,
      mimeType: 'text/csv; charset=utf-8',
      body: rows.join('\n'),
    };
  }
}
