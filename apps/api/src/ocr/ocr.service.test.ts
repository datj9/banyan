import { describe, it, expect } from 'vitest';
import PDFDocument from 'pdfkit';
import { OcrService } from '@/ocr/ocr.service';

async function renderPdf(text?: string): Promise<Buffer> {
  const doc = new PDFDocument();
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<void>((resolve) => doc.on('end', resolve));
  if (text) doc.text(text);
  doc.end();
  await done;
  return Buffer.concat(chunks);
}

describe('OcrService.extractPdfText', () => {
  const ocr = new OcrService();

  it('returns the embedded text layer of a text PDF', async () => {
    const pdf = await renderPdf('Ada Lovelace\nada@example.com');

    const text = await ocr.extractPdfText(pdf);

    expect(text).toContain('Ada Lovelace');
    expect(text).toContain('ada@example.com');
  });

  it('strips the pdf-parse page separator footer', async () => {
    const pdf = await renderPdf('Ada Lovelace');

    const text = await ocr.extractPdfText(pdf);

    expect(text).not.toMatch(/-- \d+ of \d+ --/);
  });

  it('returns null for a PDF with no text layer (image-only / blank)', async () => {
    const pdf = await renderPdf();

    await expect(ocr.extractPdfText(pdf)).resolves.toBeNull();
  });

  it('returns null instead of throwing for an unreadable buffer', async () => {
    await expect(ocr.extractPdfText(Buffer.from('not a pdf'))).resolves.toBeNull();
  });
});

describe('OcrService.renderPdfPagesToPng', () => {
  it('returns [] instead of throwing when the PDF cannot be rendered', async () => {
    const ocr = new OcrService();

    // Unreadable input fails whether or not poppler is installed on the host.
    await expect(ocr.renderPdfPagesToPng(Buffer.from('not a pdf'))).resolves.toEqual([]);
  });
});
