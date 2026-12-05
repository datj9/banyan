import { describe, it, expect } from 'vitest';
import { renderPayslipPdf, type PayslipPdfInput } from '@/payroll/payslip.pdf';

const SAMPLE: PayslipPdfInput = {
  employeeName: 'Test Employee',
  period: '2026-04',
  currency: 'IDR',
  grossEarnings: 25_000_000,
  totalDeductions: 2_215_596,
  totalEmployerCost: 1_840_404,
  netPay: 22_784_404,
  lines: [
    { code: 'gross_salary', name: 'Gross salary', kind: 'earning', amount: 25_000_000 },
    { code: 'bpjs_kes_emp', name: 'BPJS Kesehatan (employee)', kind: 'deduction', amount: 250_000 },
    { code: 'bpjs_jht_emp', name: 'BPJS JHT (employee)', kind: 'deduction', amount: 500_000 },
    { code: 'pph21_monthly', name: 'PPh 21 monthly', kind: 'deduction', amount: 1_465_596 },
    {
      code: 'bpjs_kes_er',
      name: 'BPJS Kesehatan (employer)',
      kind: 'employer_cost',
      amount: 1_000_000,
    },
    { code: 'net_pay', name: 'Net pay', kind: 'computed', amount: 22_784_404 },
  ],
};

describe('renderPayslipPdf — unencrypted (no password)', () => {
  it('produces a non-empty PDF starting with the magic header', async () => {
    const buf = await renderPayslipPdf(SAMPLE);
    expect(buf.length).toBeGreaterThan(500);
    expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('does NOT contain an /Encrypt dictionary when no password is supplied', async () => {
    const buf = await renderPayslipPdf(SAMPLE);
    expect(buf.toString('binary')).not.toContain('/Encrypt');
  });

  it('handles a payslip with no deductions or employer cost', async () => {
    const buf = await renderPayslipPdf({
      ...SAMPLE,
      lines: [SAMPLE.lines[0]!],
      totalDeductions: 0,
      totalEmployerCost: 0,
      netPay: SAMPLE.grossEarnings,
    });
    expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('renders without throwing for edge-case currency (VND, no decimals)', async () => {
    const buf = await renderPayslipPdf({
      ...SAMPLE,
      currency: 'VND',
      grossEarnings: 15_000_000,
      netPay: 14_000_000,
    });
    expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
  });
});

describe('renderPayslipPdf — encrypted (with password)', () => {
  const TEST_PASSWORD = 'fake-test-password-not-a-secret';

  it('starts with the %PDF magic header when encrypted', async () => {
    const buf = await renderPayslipPdf(SAMPLE, { password: TEST_PASSWORD });
    expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('contains an /Encrypt dictionary when a password is supplied', async () => {
    const buf = await renderPayslipPdf(SAMPLE, { password: TEST_PASSWORD });
    // pdfkit with pdfVersion:'1.7ext3' + userPassword inserts an /Encrypt object.
    expect(buf.toString('binary')).toContain('/Encrypt');
  });

  it('produces a larger output than an unencrypted PDF (encryption overhead exists)', async () => {
    const plain = await renderPayslipPdf(SAMPLE);
    const encrypted = await renderPayslipPdf(SAMPLE, { password: TEST_PASSWORD });
    // Encrypted PDFs always include additional crypto metadata.
    expect(encrypted.length).toBeGreaterThan(plain.length);
  });

  it('produces a non-empty buffer with a custom-length password', async () => {
    const buf = await renderPayslipPdf(SAMPLE, { password: 'X'.repeat(32) });
    expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(buf.toString('binary')).toContain('/Encrypt');
  });

  it('does not include the plaintext password anywhere in the PDF bytes', async () => {
    const buf = await renderPayslipPdf(SAMPLE, { password: TEST_PASSWORD });
    // The password must not appear in cleartext in the PDF stream.
    expect(buf.toString('binary')).not.toContain(TEST_PASSWORD);
  });
});
