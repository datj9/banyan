import PDFDocument from 'pdfkit';

export interface PayslipPdfLine {
  code: string;
  name: string;
  kind: 'earning' | 'deduction' | 'employer_cost' | 'computed';
  amount: number;
}

export interface PayslipPdfInput {
  employeeName: string;
  period: string;
  currency: string;
  lines: PayslipPdfLine[];
  grossEarnings: number;
  totalDeductions: number;
  totalEmployerCost: number;
  netPay: number;
  companyName?: string;
}

const ACCENT = '#15803D'; // green-700, matches the web UI
const MUTED = '#64748B'; // slate-500
const BORDER = '#E2E8F0'; // slate-200

function fmt(amount: number, currency: string): string {
  // PDF fonts can't render every locale glyph reliably — keep it ASCII.
  const n = Math.round(amount).toLocaleString('en-US');
  return `${currency} ${n}`;
}

export interface PayslipPdfOptions {
  /**
   * When set, the PDF is encrypted with AES-256 (PDF 1.7ext3).
   * Both the user password and the owner password are set to this value.
   * Permissions: high-resolution printing only; modifying and copying disabled.
   */
  password?: string;
}

export function renderPayslipPdf(
  input: PayslipPdfInput,
  options?: PayslipPdfOptions,
): Promise<Buffer> {
  const pdfOptions: PDFKit.PDFDocumentOptions = { size: 'A4', margin: 48 };

  if (options?.password) {
    pdfOptions.userPassword = options.password;
    pdfOptions.ownerPassword = options.password;
    pdfOptions.permissions = {
      printing: 'highResolution',
      modifying: false,
      copying: false,
      annotating: false,
      fillingForms: false,
      contentAccessibility: false,
      documentAssembly: false,
    };
    pdfOptions.pdfVersion = '1.7ext3';
  }

  const doc = new PDFDocument(pdfOptions);
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const earnings = input.lines.filter((l) => l.kind === 'earning');
  const deductions = input.lines.filter((l) => l.kind === 'deduction');
  const employerCost = input.lines.filter((l) => l.kind === 'employer_cost');

  // Header
  doc
    .fillColor(ACCENT)
    .fontSize(18)
    .font('Helvetica-Bold')
    .text(input.companyName ?? 'HR Portal', { align: 'left' });
  doc.fillColor(MUTED).fontSize(9).font('Helvetica').text('Payslip', { align: 'left' });
  doc.moveDown(1);

  // Meta block
  doc.fillColor('#0F172A').fontSize(11).font('Helvetica');
  metaRow(doc, 'Employee', input.employeeName);
  metaRow(doc, 'Pay period', input.period);
  metaRow(doc, 'Currency', input.currency);
  doc.moveDown(0.5);

  hr(doc);
  doc.moveDown(0.5);

  // Earnings
  sectionTitle(doc, 'Earnings');
  for (const l of earnings) lineRow(doc, l.name, fmt(l.amount, input.currency));
  totalRow(doc, 'Total earnings', fmt(input.grossEarnings, input.currency));
  doc.moveDown(0.5);

  // Deductions
  sectionTitle(doc, 'Deductions');
  if (deductions.length === 0) {
    doc.fillColor(MUTED).fontSize(10).font('Helvetica').text('— none —');
  } else {
    for (const l of deductions) lineRow(doc, l.name, '- ' + fmt(l.amount, input.currency));
  }
  totalRow(doc, 'Total deductions', '- ' + fmt(input.totalDeductions, input.currency));
  doc.moveDown(0.5);

  hr(doc);
  doc.moveDown(0.3);

  // Net pay — emphasised
  doc.fillColor(ACCENT).fontSize(13).font('Helvetica-Bold');
  const netLabelY = doc.y;
  doc.text('NET PAY', 48, netLabelY);
  doc.text(fmt(input.netPay, input.currency), 48, netLabelY, { align: 'right' });
  doc.moveDown(1);

  // Employer cost (informational)
  if (employerCost.length > 0) {
    hr(doc);
    doc.moveDown(0.5);
    sectionTitle(doc, 'Employer contributions (not deducted from net pay)');
    for (const l of employerCost) lineRow(doc, l.name, fmt(l.amount, input.currency));
    totalRow(doc, 'Total employer cost', fmt(input.totalEmployerCost, input.currency));
  }

  // Footer
  doc.moveDown(2);
  doc
    .fillColor(MUTED)
    .fontSize(8)
    .font('Helvetica')
    .text(`Generated ${new Date().toISOString().slice(0, 10)} — questions: ask your HR team.`, {
      align: 'center',
    });

  doc.end();
  return done;
}

function metaRow(doc: PDFKit.PDFDocument, label: string, value: string) {
  const y = doc.y;
  doc
    .fillColor(MUTED)
    .fontSize(9)
    .font('Helvetica')
    .text(label.toUpperCase(), 48, y, { width: 120 });
  doc.fillColor('#0F172A').fontSize(11).font('Helvetica-Bold').text(value, 168, y);
  doc.moveDown(0.3);
}

function sectionTitle(doc: PDFKit.PDFDocument, title: string) {
  doc
    .fillColor(MUTED)
    .fontSize(9)
    .font('Helvetica-Bold')
    .text(title.toUpperCase(), { underline: false });
  doc.moveDown(0.2);
}

function lineRow(doc: PDFKit.PDFDocument, label: string, value: string) {
  const y = doc.y;
  doc.fillColor('#334155').fontSize(10).font('Helvetica').text(label, 60, y, { width: 320 });
  doc
    .fillColor('#0F172A')
    .fontSize(10)
    .font('Helvetica')
    .text(value, 380, y, { width: 167, align: 'right' });
  doc.moveDown(0.3);
}

function totalRow(doc: PDFKit.PDFDocument, label: string, value: string) {
  const y = doc.y + 2;
  doc.strokeColor(BORDER).lineWidth(0.5).moveTo(48, y).lineTo(547, y).stroke();
  doc.moveDown(0.2);
  const yy = doc.y;
  doc.fillColor('#0F172A').fontSize(10).font('Helvetica-Bold').text(label, 48, yy, { width: 320 });
  doc
    .fillColor('#0F172A')
    .fontSize(10)
    .font('Helvetica-Bold')
    .text(value, 380, yy, { width: 167, align: 'right' });
  doc.moveDown(0.5);
}

function hr(doc: PDFKit.PDFDocument) {
  doc.strokeColor(BORDER).lineWidth(0.5).moveTo(48, doc.y).lineTo(547, doc.y).stroke();
}
