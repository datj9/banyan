import type { BankFileGenerator, BankFileInput } from '@/payroll/exports/exports.types';

// BCA Mass Payment: pipe-delimited, ISO-8859-1, no header.
// Format per line: [account]|[name ≤35 chars]|[integer amount]|[memo]
export class BCAGenerator implements BankFileGenerator {
  readonly format = 'id-bca';
  readonly countries = ['ID'] as const;

  generate(input: BankFileInput): { filename: string; mimeType: string; body: Buffer } {
    const memo = `Salary ${input.payRun.period}`;
    const lines = input.payslips.map((p) => {
      const name = p.employeeName.substring(0, 35);
      const amount = Math.round(p.netPay);
      return `${p.bankAccount}|${name}|${amount}|${memo}`;
    });
    const content = lines.join('\n');
    const runId8 = input.payRun.id.substring(0, 8);
    const filename = `bca-payroll-${input.payRun.period}-${runId8}.txt`;
    return {
      filename,
      mimeType: 'text/plain',
      // ISO-8859-1 — latin1 is the same single-byte encoding
      body: Buffer.from(content, 'latin1'),
    };
  }
}
