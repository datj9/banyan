/**
 * Tests for GlobalExceptionFilter using lightweight in-memory mocks
 * (no real HTTP server needed — we test the filter's catch() behaviour directly).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  HttpStatus,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  UnauthorizedException,
} from '@nestjs/common';
import type { ArgumentsHost } from '@nestjs/common';
import { GlobalExceptionFilter } from '@/common/errors/global-exception.filter';
import { StructuredHttpException } from '@/common/errors/structured-http.exception';

// ── Minimal mock for ArgumentsHost ────────────────────────────────────────────

interface MockResponse {
  statusCode: number | null;
  body: unknown;
  status: (code: number) => MockResponse;
  json: (body: unknown) => void;
}

function buildMockHost(response: MockResponse): ArgumentsHost {
  return {
    switchToHttp: () => ({
      getResponse: () => response,
    }),
  } as unknown as ArgumentsHost;
}

function buildResponse(): MockResponse {
  const res: MockResponse = {
    statusCode: null,
    body: null,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(body: unknown) {
      res.body = body;
    },
  };
  return res;
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('GlobalExceptionFilter — StructuredHttpException passthrough', () => {
  let filter: GlobalExceptionFilter;
  beforeEach(() => {
    filter = new GlobalExceptionFilter();
  });

  it('serializes a StructuredHttpException verbatim', () => {
    const exception = new StructuredHttpException({
      status: HttpStatus.BAD_REQUEST,
      error: 'Bad Request',
      message: 'Annual leave blocked during probation.',
      code: 'LEAVE_ANNUAL_BLOCKED_DURING_PROBATION',
      field: 'leaveType',
      params: { probationEndDate: '2026-08-01' },
    });

    const response = buildResponse();
    filter.catch(exception, buildMockHost(response));

    expect(response.statusCode).toBe(400);
    const body = response.body as Record<string, unknown>;
    expect(body.code).toBe('LEAVE_ANNUAL_BLOCKED_DURING_PROBATION');
    expect(body.field).toBe('leaveType');
    expect(body.params).toEqual({ probationEndDate: '2026-08-01' });
    expect(body.message).toBe('Annual leave blocked during probation.');
  });
});

describe('GlobalExceptionFilter — plain HttpException backwards compat', () => {
  let filter: GlobalExceptionFilter;
  beforeEach(() => {
    filter = new GlobalExceptionFilter();
  });

  it('passes through BadRequestException without adding a code field', () => {
    const exception = new BadRequestException('foo');
    const response = buildResponse();
    filter.catch(exception, buildMockHost(response));

    expect(response.statusCode).toBe(400);
    const body = response.body as Record<string, unknown>;
    expect(body.message).toBe('foo');
    expect('code' in body).toBe(false);
  });
});

describe('GlobalExceptionFilter — ValidationPipe array payload → VALIDATION_FAILED', () => {
  let filter: GlobalExceptionFilter;
  beforeEach(() => {
    filter = new GlobalExceptionFilter();
  });

  it('emits VALIDATION_FAILED with first message from string[] payload', () => {
    // ValidationPipe default shape: { message: string[], error: string, statusCode: number }
    const exception = new BadRequestException({
      message: ['leaveType must be a valid enum value'],
      error: 'Bad Request',
      statusCode: 400,
    });
    const response = buildResponse();
    filter.catch(exception, buildMockHost(response));

    expect(response.statusCode).toBe(400);
    const body = response.body as Record<string, unknown>;
    expect(body.code).toBe('VALIDATION_FAILED');
    expect(body.message).toBe('leaveType must be a valid enum value');
  });

  it('lifts _field into the response when ValidationPipe factory sets it', () => {
    const exception = new BadRequestException({
      message: ['leaveType must be valid'],
      _field: 'leaveType',
      error: 'Bad Request',
      statusCode: 400,
    });
    const response = buildResponse();
    filter.catch(exception, buildMockHost(response));

    const body = response.body as Record<string, unknown>;
    expect(body.field).toBe('leaveType');
    expect(body.code).toBe('VALIDATION_FAILED');
  });
});

describe('GlobalExceptionFilter — 401/403/404 sanitization', () => {
  let filter: GlobalExceptionFilter;
  beforeEach(() => {
    filter = new GlobalExceptionFilter();
  });

  it('NotFoundException returns generic not-found message, no PII echoed', () => {
    const exception = new NotFoundException('User /etc/passwd not found');
    const response = buildResponse();
    filter.catch(exception, buildMockHost(response));

    expect(response.statusCode).toBe(404);
    const body = response.body as Record<string, unknown>;
    expect(body.message).toBe('The requested resource was not found.');
    expect(String(body.message)).not.toContain('/etc/passwd');
  });

  it('ForbiddenException returns generic permission message, no ownership details', () => {
    const exception = new ForbiddenException('not your claim');
    const response = buildResponse();
    filter.catch(exception, buildMockHost(response));

    expect(response.statusCode).toBe(403);
    const body = response.body as Record<string, unknown>;
    expect(String(body.message)).not.toContain('not your claim');
    expect(body.message).toBe('You do not have permission to perform this action.');
  });

  it('UnauthorizedException returns generic authentication message', () => {
    const exception = new UnauthorizedException();
    const response = buildResponse();
    filter.catch(exception, buildMockHost(response));

    expect(response.statusCode).toBe(401);
    const body = response.body as Record<string, unknown>;
    expect(body.message).toBe('Authentication required.');
  });
});

describe('GlobalExceptionFilter — uncaught errors', () => {
  let filter: GlobalExceptionFilter;
  beforeEach(() => {
    filter = new GlobalExceptionFilter();
    // Suppress logger output in tests
    vi.spyOn(filter['logger'], 'error').mockImplementation(() => undefined);
  });

  it('returns 500 with INTERNAL_ERROR code, no leaked substrings', () => {
    const exception = new Error('boom: /etc/passwd SQL: SELECT * FROM users');
    const response = buildResponse();
    filter.catch(exception, buildMockHost(response));

    expect(response.statusCode).toBe(500);
    const body = response.body as Record<string, unknown>;
    expect(body.code).toBe('INTERNAL_ERROR');
    expect(body.message).toBe('Something went wrong. Please try again.');
    expect(JSON.stringify(body)).not.toContain('/etc/passwd');
    expect(JSON.stringify(body)).not.toContain('SQL');
    expect(JSON.stringify(body)).not.toContain('SELECT');
  });

  it('handles non-Error thrown values gracefully', () => {
    const response = buildResponse();
    filter.catch('raw string thrown', buildMockHost(response));

    expect(response.statusCode).toBe(500);
    const body = response.body as Record<string, unknown>;
    expect(body.code).toBe('INTERNAL_ERROR');
  });
});
