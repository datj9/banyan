import { HttpException, HttpStatus } from '@nestjs/common';

/** Non-PII param values only: ISO dates, integer counts, enum labels. */
export type StructuredParams = Record<string, string | number | boolean | null>;

/**
 * Allowed structured error code prefixes.
 * Generic codes need no prefix; domain codes must start with one of the known prefixes.
 */
const GENERIC_CODES = new Set(['VALIDATION_FAILED', 'INTERNAL_CONFLICT', 'INTERNAL_ERROR']);
const DOMAIN_PREFIXES = ['LEAVE_', 'REIMB_', 'TRAVEL_', 'RECRUIT_', 'UPLOAD_'];
const CODE_FORMAT = /^[A-Z][A-Z0-9_]+$/;

function assertValidCode(code: string): void {
  if (!CODE_FORMAT.test(code)) {
    throw new Error(
      `StructuredHttpException: code "${code}" must match /^[A-Z][A-Z0-9_]+$/ (SCREAMING_SNAKE)`,
    );
  }
  const isGeneric = GENERIC_CODES.has(code);
  const hasDomainPrefix = DOMAIN_PREFIXES.some((prefix) => code.startsWith(prefix));
  if (!isGeneric && !hasDomainPrefix) {
    throw new Error(
      `StructuredHttpException: code "${code}" must be a known generic code or start with a domain prefix (${DOMAIN_PREFIXES.join(', ')})`,
    );
  }
}

export interface StructuredHttpExceptionOptions {
  status: HttpStatus;
  error: string;
  message: string;
  code: string;
  field?: string;
  params?: StructuredParams;
}

export interface StructuredErrorResponse {
  statusCode: number;
  error: string;
  message: string;
  code: string;
  field?: string;
  params?: StructuredParams;
}

export class StructuredHttpException extends HttpException {
  readonly code: string;
  readonly field: string | undefined;
  readonly params: StructuredParams | undefined;

  constructor(options: StructuredHttpExceptionOptions) {
    assertValidCode(options.code);

    const responseBody: StructuredErrorResponse = {
      statusCode: options.status,
      error: options.error,
      message: options.message,
      code: options.code,
    };

    if (options.field !== undefined) {
      responseBody.field = options.field;
    }
    if (options.params !== undefined) {
      responseBody.params = options.params;
    }

    super(responseBody, options.status);

    this.code = options.code;
    this.field = options.field;
    this.params = options.params;
  }
}
