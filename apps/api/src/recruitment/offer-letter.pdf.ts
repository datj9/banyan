/**
 * Offer-letter PDF renderer (HR-18 slice 5).
 *
 * Pure function — takes a typed input and returns the PDF Buffer. Slice 7
 * reuses the same pdfkit setup for reject letters; keeping the shared
 * primitives (header, hr, sectionTitle) co-located in this file mirrors
 * the `payslip.pdf.ts` convention used elsewhere in the repo.
 */
import PDFDocument from 'pdfkit';

export interface OfferLetterInput {
  candidateFullName: string;
  positionApplied: string;
  salaryAmount: number;
  salaryCurrency: string;
  bonusAmount: number | null;
  startDate: string; // ISO yyyy-mm-dd
  companyName?: string;
  signatoryName?: string;
  signatoryTitle?: string;
}

const ACCENT = '#15803D';
const MUTED = '#64748B';
const BORDER = '#E2E8F0';

function fmtMoney(amount: number, currency: string): string {
  const n = Math.round(amount).toLocaleString('en-US');
  return `${currency} ${n}`;
}

function fmtDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
}

export function renderOfferLetterPdf(input: OfferLetterInput): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margin: 56 });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  // Header
  doc
    .fillColor(ACCENT)
    .fontSize(22)
    .font('Helvetica-Bold')
    .text(input.companyName ?? 'HR Portal', { align: 'left' });
  doc.fillColor(MUTED).fontSize(11).font('Helvetica').text('Offer of Employment');
  doc.moveDown(1.5);

  // Date
  doc
    .fillColor('#0F172A')
    .fontSize(10)
    .text(
      new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }),
      {
        align: 'right',
      },
    );
  doc.moveDown(1);

  // Greeting
  doc.fillColor('#0F172A').fontSize(12).font('Helvetica');
  doc.text(`Dear ${input.candidateFullName},`);
  doc.moveDown(0.75);

  doc.text(
    `We are pleased to offer you the position of ${input.positionApplied} at ${
      input.companyName ?? 'our company'
    }. The terms of this offer are set out below.`,
    { align: 'justify' },
  );
  doc.moveDown(1);

  // Terms
  hr(doc);
  doc.moveDown(0.5);
  sectionTitle(doc, 'Compensation');
  termRow(doc, 'Position', input.positionApplied);
  termRow(doc, 'Annual salary', fmtMoney(input.salaryAmount, input.salaryCurrency));
  if (input.bonusAmount !== null && input.bonusAmount > 0) {
    termRow(doc, 'Sign-on bonus', fmtMoney(input.bonusAmount, input.salaryCurrency));
  }
  termRow(doc, 'Start date', fmtDate(input.startDate));
  doc.moveDown(0.5);
  hr(doc);
  doc.moveDown(1);

  // Body
  doc.fontSize(11).fillColor('#0F172A');
  doc.text(
    'This offer is contingent on successful completion of background and reference checks where applicable. ' +
      'Please acknowledge your acceptance with your HR contact at your earliest convenience.',
    { align: 'justify' },
  );
  doc.moveDown(2);
  doc.text('Sincerely,', { align: 'left' });
  doc.moveDown(2);
  doc.font('Helvetica-Bold').text(input.signatoryName ?? 'Human Resources');
  if (input.signatoryTitle) {
    doc.font('Helvetica').fillColor(MUTED).text(input.signatoryTitle);
  }

  doc.end();
  return done;
}

function hr(doc: PDFKit.PDFDocument): void {
  doc
    .strokeColor(BORDER)
    .lineWidth(0.5)
    .moveTo(doc.x, doc.y)
    .lineTo(doc.page.width - doc.page.margins.right, doc.y)
    .stroke();
}

function sectionTitle(doc: PDFKit.PDFDocument, title: string): void {
  doc.fillColor(ACCENT).fontSize(11).font('Helvetica-Bold').text(title.toUpperCase());
  doc.moveDown(0.25);
  doc.fillColor('#0F172A').font('Helvetica').fontSize(11);
}

function termRow(doc: PDFKit.PDFDocument, label: string, value: string): void {
  const labelWidth = 140;
  const y = doc.y;
  doc
    .font('Helvetica')
    .fillColor(MUTED)
    .fontSize(10)
    .text(label, { width: labelWidth, continued: false });
  doc.moveUp();
  doc
    .font('Helvetica-Bold')
    .fillColor('#0F172A')
    .fontSize(11)
    .text(value, doc.page.margins.left + labelWidth, y, {
      width: doc.page.width - doc.page.margins.right - doc.page.margins.left - labelWidth,
    });
}
