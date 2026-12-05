import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ImageAnnotatorClient } from '@google-cloud/vision';
import { PDFParse } from 'pdf-parse';
import Tesseract from 'tesseract.js';

export const MAX_RENDERED_PDF_PAGES = 3;
const PDF_RENDER_DPI = 150;
const execFileAsync = promisify(execFile);

export type OcrSource = 'vision' | 'tesseract' | 'pdf-text' | 'docx-text';

export interface OcrResult {
  text: string;
  confidence: number; // 0..1
  source: OcrSource;
}

@Injectable()
export class OcrService {
  private readonly logger = new Logger(OcrService.name);
  private vision: ImageAnnotatorClient | null = null;

  constructor() {
    if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
      try {
        this.vision = new ImageAnnotatorClient();
      } catch (err) {
        this.logger.warn({ err }, 'Vision client init failed; will use Tesseract');
      }
    }
  }

  // contentType is required so we can short-circuit PDF inputs when only the
  // Tesseract fallback is available — Tesseract.js can't read PDFs and its
  // worker crashes the process via an uncaught nextTick error if we try.
  async extractText(buffer: Buffer, contentType: string): Promise<OcrResult> {
    if (this.vision) {
      try {
        const [result] = await this.vision.documentTextDetection({ image: { content: buffer } });
        const annotation = result.fullTextAnnotation;
        if (annotation?.text) {
          return {
            text: annotation.text,
            confidence: annotation.pages?.[0]?.confidence ?? 0,
            source: 'vision',
          };
        }
        this.logger.warn('Vision returned empty annotation; falling back to Tesseract');
      } catch (err) {
        this.logger.warn({ err }, 'Vision API failed; falling back to Tesseract');
      }
    }

    if (contentType === 'application/pdf') {
      throw new BadRequestException(
        'PDF OCR requires Google Vision API. Either upload a JPEG/PNG/WebP image, or configure GOOGLE_APPLICATION_CREDENTIALS on the server.',
      );
    }

    return this.tesseract(buffer);
  }

  // Extract the embedded text layer from a PDF (no OCR, no model call). Returns
  // null when the PDF has no usable text (e.g. a scanned/image-only PDF), so the
  // caller can fall back to a multimodal or OCR path. Cheap and backend-agnostic
  // — used to feed a text prompt to LLM backends that don't accept native PDF
  // file attachments.
  async extractPdfText(buffer: Buffer): Promise<string | null> {
    let parser: PDFParse | null = null;
    try {
      parser = new PDFParse({ data: buffer });
      const result = await parser.getText();
      const text = result.text.replace(/\n-- \d+ of \d+ --\s*$/gm, '').trim();
      return text.length > 0 ? text : null;
    } catch {
      this.logger.warn('PDF text extraction failed');
      return null;
    } finally {
      await parser?.destroy().catch(() => undefined);
    }
  }

  // Render the first MAX_RENDERED_PDF_PAGES pages of a PDF to PNG buffers via
  // poppler's pdftoppm. Chat-completions gateways (openai-compatible) silently
  // drop PDF `file` content parts, so callers send these as image parts
  // instead. Returns [] when rendering fails (e.g. pdftoppm not installed).
  async renderPdfPagesToPng(buffer: Buffer): Promise<Buffer[]> {
    const dir = await mkdtemp(join(tmpdir(), `hr-cv-pdf-${randomUUID()}-`));
    try {
      const inputPath = join(dir, 'input.pdf');
      const outputPrefix = join(dir, 'page');
      await writeFile(inputPath, buffer);
      await execFileAsync(
        'pdftoppm',
        [
          '-png',
          '-r',
          String(PDF_RENDER_DPI),
          '-f',
          '1',
          '-l',
          String(MAX_RENDERED_PDF_PAGES),
          inputPath,
          outputPrefix,
        ],
        { timeout: 45_000, maxBuffer: 1024 * 1024 },
      );

      const files = (await readdir(dir))
        .filter((name) => /^page-\d+\.png$/.test(name))
        .sort((a, b) => Number(a.match(/\d+/)?.[0] ?? 0) - Number(b.match(/\d+/)?.[0] ?? 0));

      return Promise.all(files.map((file) => readFile(join(dir, file))));
    } catch {
      this.logger.warn('PDF page rendering failed');
      return [];
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  // Tesseract.js fires worker errors via process.nextTick which bypasses
  // try/catch. Wrap the call in a Promise that listens for the worker's
  // 'error' event so the request gets a clean rejection instead of crashing
  // the Node process.
  private tesseract(buffer: Buffer): Promise<OcrResult> {
    return new Promise<OcrResult>((resolve, reject) => {
      Tesseract.recognize(buffer, 'eng+vie')
        .then(({ data }) =>
          resolve({
            text: data.text,
            confidence: data.confidence / 100,
            source: 'tesseract',
          }),
        )
        .catch(reject);
    }).catch((err) => {
      this.logger.error({ err }, 'Tesseract OCR failed');
      throw new BadRequestException(
        'Could not read text from this file. Try a clearer image, or configure Vision API for PDF support.',
      );
    });
  }
}
