/**
 * Magic-byte MIME sniffing utility.
 *
 * File upload endpoints must NOT trust `req.file.mimetype` — it is supplied
 * by the client and is trivially forgeable (e.g. sending HTML with
 * `Content-Type: application/pdf`).  This module provides a shared helper
 * that validates the actual file bytes via `file-type` before the file is
 * stored or its content type is recorded in the database.
 *
 * file-type v20+ is ESM-only; a dynamic import() is used inside the async
 * function so this CJS/CommonJS module can load it without tsconfig changes.
 */

import { HttpStatus } from '@nestjs/common';
import { StructuredHttpException } from '@/common/errors/structured-http.exception';

/** Structured error for upload MIME validation failures. */
export class UploadValidationException extends StructuredHttpException {
  constructor(message: string, code: string, field?: string) {
    super({
      status: HttpStatus.UNSUPPORTED_MEDIA_TYPE,
      error: 'Unsupported Media Type',
      message,
      code,
      field,
    });
  }
}

/**
 * Validates an uploaded file's magic bytes against an allow-list of MIME types.
 *
 * @param buffer        Raw bytes from `req.file.buffer`.
 * @param allowed      Set or array of MIME types permitted for this endpoint.
 * @param options.code  Structured error code (must start with a known prefix).
 * @param options.field  Field name to include in the error response.
 * @param options.allowMagicLess  When true, null magic-byte results are
 *                       accepted as-is.  Use for endpoints that handle files
 *                       whose type file-type cannot detect (e.g. CSV, plain
 *                       text).  The returned MIME will be
 *                       'application/octet-stream' so the caller must decide
 *                       whether to use that or fall back to an extension-based
 *                       heuristic.
 * @returns the validated MIME type to store instead of req.file.mimetype.
 */
export async function validateUpload(
  buffer: Buffer,
  allowed: Set<string> | string[],
  options: {
    code: string;
    field?: string;
    allowMagicLess?: boolean;
  },
): Promise<string> {
  // Reject empty files — cannot be validated.
  if (buffer.length === 0) {
    throw new UploadValidationException('file is empty', options.code, options.field);
  }

  const allowedSet = allowed instanceof Set ? allowed : new Set(allowed);

  // file-type v20+ is ESM-only: load it dynamically inside the async fn.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { fileTypeFromBuffer } = await import('file-type');
  const detected = await fileTypeFromBuffer(buffer);

  if (detected) {
    if (!allowedSet.has(detected.mime)) {
      throw new UploadValidationException(
        `file type not allowed: ${detected.mime}`,
        options.code,
        options.field,
      );
    }
    return detected.mime;
  }

  // Magic bytes not detected.
  if (options.allowMagicLess) {
    // Caller handles magic-less types — return a safe fallback.
    return 'application/octet-stream';
  }

  // file-type returned null with no fallback flag.
  // This catches disguised payloads: HTML with MIME='application/pdf', etc.
  throw new UploadValidationException(
    'could not determine file type from content',
    options.code,
    options.field,
  );
}
