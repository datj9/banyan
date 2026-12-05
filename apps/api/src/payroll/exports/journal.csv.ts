import type { JournalInput } from '@/payroll/exports/exports.types';

function periodLastDay(period: string): string {
  const [year, month] = period.split('-').map(Number) as [number, number];
  const lastDay = new Date(year, month, 0).getDate();
  return `${period}-${String(lastDay).padStart(2, '0')}`;
}

function csvEscape(s: string): string {
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function row(...fields: (string | number)[]): string {
  return fields.map((f) => csvEscape(String(f))).join(',');
}

// Journal entry CSV — UTF-8, header: date,account,debit,credit,memo
//
// Per payslip:
//   1 row  — DR 6000-Salary (gross)
//   N rows — CR 2200-{CODE} per deduction line (employee-side statutory liability)
//   M rows — DR+CR 6100-{CODE} per employer_cost line (employer expense + liability, same amount)
//
// Net pay and cash credit are handled by the bank file transfer; the journal
// records accrual entries only. Account codes are placeholders — admins map
// to their real chart of accounts.
export function generateJournal(input: JournalInput): string {
  const date = periodLastDay(input.payRun.period);
  const lines: string[] = ['date,account,debit,credit,memo'];

  for (const slip of input.payslips) {
    const name = slip.employeeName;

    // DR salary expense = gross
    lines.push(
      row(
        date,
        '6000-Salary',
        Math.round(slip.gross),
        '',
        `Salary ${input.payRun.period} - ${name}`,
      ),
    );

    // CR liability per employee deduction line
    for (const l of slip.lines.filter((x) => x.kind === 'deduction')) {
      const account = `2200-${l.componentCode.toUpperCase()}`;
      lines.push(row(date, account, '', Math.round(l.amount), `${l.componentCode} - ${name}`));
    }

    // DR employer expense + CR employer liability (compact: both columns = same amount)
    for (const l of slip.lines.filter((x) => x.kind === 'employer_cost')) {
      const account = `6100-${l.componentCode.toUpperCase()}`;
      lines.push(
        row(
          date,
          account,
          Math.round(l.amount),
          Math.round(l.amount),
          `Employer ${l.componentCode} - ${name}`,
        ),
      );
    }
  }

  return lines.join('\n');
}

export function generateJournalFilename(payRun: { id: string; period: string }): string {
  return `journal-${payRun.period}-${payRun.id.substring(0, 8)}.csv`;
}
