/**
 * Reject-letter PDF renderer (HR-18 slice 7). Mirrors the offer-letter
 * renderer's structure (pure function returning a Buffer) so the delivery
 * processor can treat both kinds uniformly.
 */
import PDFDocument from 'pdfkit';

export interface RejectLetterInput {
  candidateFullName: string;
  positionApplied: string;
  companyName?: string;
  overrideReason?: string; // populated when HR rejects despite no failed round
  signatoryName?: string;
  signatoryTitle?: string;
}

const ACCENT = '#15803D';
const MUTED = '#64748B';

export function renderRejectLetterPdf(input: RejectLetterInput): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margin: 56 });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  doc
    .fillColor(ACCENT)
    .fontSize(22)
    .font('Helvetica-Bold')
    .text(input.companyName ?? 'HR Portal', { align: 'left' });
  doc.fillColor(MUTED).fontSize(11).font('Helvetica').text('Update on your application');
  doc.moveDown(1.5);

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

  doc.fontSize(12).fillColor('#0F172A').font('Helvetica');
  doc.text(`Dear ${input.candidateFullName},`);
  doc.moveDown(0.75);
  doc.text(
    `Thank you for your interest in the ${input.positionApplied} role at ${
      input.companyName ?? 'our company'
    }. After careful review we have decided to move forward with other candidates whose experience more closely matches the requirements at this time.`,
    { align: 'justify' },
  );
  doc.moveDown(0.5);
  doc.text(
    'We appreciate the time you invested in our process and wish you continued success in your search.',
    { align: 'justify' },
  );

  // Internal override note is NOT shown in the candidate-facing letter body.
  // Keeping it out of the rendered PDF lets HR record a justification for the
  // audit trail without exposing internal decision rationale to the candidate.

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
