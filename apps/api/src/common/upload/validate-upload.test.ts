/**
 * Unit tests for the magic-byte MIME sniffing utility.
 *
 * These tests run against the real file-type library via dynamic import() so
 * they cover actual magic-byte detection without mocking the core library.
 */

import 'reflect-metadata';
import { describe, it, expect } from 'vitest';
import { validateUpload, UploadValidationException } from '@/common/upload/validate-upload';

// ─── Helpers ───────────────────────────────────────────────────────────────────

/** Minimal valid JPEG: SOI + JFIF APP0 segment (enough for file-type). */
function jpegBuffer(): Buffer {
  // Minimal JPEG: SOI (FFD8) + APP0 JFIF marker
  return Buffer.from([
    0xff,
    0xd8, // SOI
    0xff,
    0xe0, // APP0 marker
    0x00,
    0x10, // length = 16
    0x4a,
    0x46,
    0x49,
    0x46,
    0x00, // 'JFIF\0'
    0x01,
    0x01, // version 1.1
    0x00,
    0x48,
    0x00,
    0x48, // density 72x72
    0x00,
    0x00, // thumbnail
  ]);
}

/** Minimal valid PNG: PNG signature + IHDR chunk. */
function pngBuffer(): Buffer {
  return Buffer.from([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a, // PNG signature
    0x00,
    0x00,
    0x00,
    0x0d, // IHDR length = 13
    0x49,
    0x48,
    0x44,
    0x52, // 'IHDR'
    0x00,
    0x00,
    0x00,
    0x01, // width = 1
    0x00,
    0x00,
    0x00,
    0x01, // height = 1
    0x08,
    0x02, // bit depth 8, RGB
    0x00,
    0x00,
    0x00, // compression, filter, interlace
    0x90,
    0x77,
    0x53,
    0xde, // CRC
  ]);
}

/** Minimal valid PDF: PDF header with at least one object. */
function pdfBuffer(): Buffer {
  return Buffer.from(
    '%PDF-1.4\n' +
      '1 0 obj<</Type/Catalog/Pages 2 0 R>>\nendobj\n' +
      'trailer<</Size 1/Root 1 0 R>>\nstartxref\n0\n%%EOF',
    'binary',
  );
}

/**
 * HTML file that a malicious client might try to upload with
 * Content-Type: application/pdf.  file-type detects this as text/html,
 * which must NOT be on any safe allow-list.
 */
function htmlDisguisedAsPdfBuffer(): Buffer {
  return Buffer.from('<!DOCTYPE html><html><head><script>alert(1)</script></head></html>', 'utf8');
}

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('validateUpload', () => {
  it('returns detected mime for a valid JPEG', async () => {
    const mime = await validateUpload(jpegBuffer(), ['image/jpeg'], {
      code: 'UPLOAD_MIME_INVALID',
    });
    expect(mime).toBe('image/jpeg');
  });

  it('returns detected mime for a valid PNG', async () => {
    const mime = await validateUpload(pngBuffer(), ['image/png'], {
      code: 'UPLOAD_MIME_INVALID',
    });
    expect(mime).toBe('image/png');
  });

  it('returns detected mime for a valid PDF', async () => {
    const mime = await validateUpload(pdfBuffer(), ['application/pdf'], {
      code: 'UPLOAD_MIME_INVALID',
    });
    expect(mime).toBe('application/pdf');
  });

  it('returns detected mime when buffer matches first type in allow-list', async () => {
    const mime = await validateUpload(
      jpegBuffer(),
      ['image/jpeg', 'image/png', 'application/pdf'],
      { code: 'UPLOAD_MIME_INVALID' },
    );
    expect(mime).toBe('image/jpeg');
  });

  it('rejects HTML disguised as PDF (client says PDF, magic bytes say text/html)', async () => {
    await expect(
      validateUpload(
        htmlDisguisedAsPdfBuffer(),
        ['application/pdf'], // client claimed PDF is allowed
        { code: 'UPLOAD_MIME_INVALID', field: 'file' },
      ),
    ).rejects.toThrow(UploadValidationException);
  });

  it('throws UploadValidationException when detected mime is not in allow-list', async () => {
    // Client sends a JPEG but the endpoint only allows PDF.
    await expect(
      validateUpload(jpegBuffer(), ['application/pdf'], {
        code: 'UPLOAD_MIME_INVALID',
        field: 'receipt',
      }),
    ).rejects.toThrow(UploadValidationException);
  });

  it('throws UploadValidationException for empty buffer', async () => {
    await expect(
      validateUpload(Buffer.alloc(0), ['image/jpeg'], {
        code: 'UPLOAD_MIME_INVALID',
      }),
    ).rejects.toThrow(UploadValidationException);
  });

  it('throws UploadValidationException when file-type returns null and allowMagicLess is false', async () => {
    // Empty enough that file-type returns null; no magic-less flag set.
    await expect(
      validateUpload(Buffer.from([0x00, 0x00, 0x00]), ['image/jpeg'], {
        code: 'UPLOAD_MIME_INVALID',
      }),
    ).rejects.toThrow(UploadValidationException);
  });

  it('returns application/octet-stream when file-type returns null and allowMagicLess is true', async () => {
    const result = await validateUpload(Buffer.from([0x00, 0x00, 0x00]), ['image/jpeg'], {
      code: 'UPLOAD_MIME_INVALID',
      allowMagicLess: true,
    });
    expect(result).toBe('application/octet-stream');
  });

  it('sets the correct StructuredHttpException fields on the thrown error', async () => {
    try {
      await validateUpload(Buffer.alloc(0), ['image/jpeg'], {
        code: 'UPLOAD_MIME_INVALID',
        field: 'attachment',
      });
      expect.fail('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(UploadValidationException);
      const e = err as UploadValidationException;
      expect(e.getResponse()).toMatchObject({
        statusCode: 415,
        error: 'Unsupported Media Type',
        code: 'UPLOAD_MIME_INVALID',
        field: 'attachment',
      });
    }
  });

  it('accepts an array as the allowed parameter', async () => {
    const mime = await validateUpload(jpegBuffer(), ['image/jpeg', 'image/png'], {
      code: 'UPLOAD_MIME_INVALID',
    });
    expect(mime).toBe('image/jpeg');
  });
});
