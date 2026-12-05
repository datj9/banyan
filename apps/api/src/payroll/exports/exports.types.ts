export interface BankFileGenerator {
  format: string;
  countries: readonly string[];
  generate(input: BankFileInput): { filename: string; mimeType: string; body: Buffer | string };
}

export interface BankFileInput {
  payRun: { id: string; countryCode: string; period: string };
  payerAccount: { name: string; number: string; bankCode: string };
  payslips: Array<{
    employeeCode: string;
    employeeId: string;
    employeeName: string;
    bankName: string;
    bankAccount: string;
    netPay: number;
    currency: string;
    description: string;
  }>;
}

export interface JournalInput {
  payRun: { period: string };
  payslips: Array<{
    employeeName: string;
    gross: number;
    netPay: number;
    lines: Array<{
      componentCode: string;
      kind: string;
      amount: number;
    }>;
  }>;
}
