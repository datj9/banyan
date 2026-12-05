import { describe, it, expect } from 'vitest';
import { HttpStatus } from '@nestjs/common';
import { StructuredHttpException } from '@/common/errors/structured-http.exception';

describe('StructuredHttpException — valid construction', () => {
  it('serializes a full leave error correctly', () => {
    const exception = new StructuredHttpException({
      status: HttpStatus.BAD_REQUEST,
      error: 'Bad Request',
      message: 'Annual leave is not available during probation.',
      code: 'LEAVE_ANNUAL_BLOCKED_DURING_PROBATION',
      field: 'leaveType',
      params: { probationEndDate: '2026-08-01' },
    });

    const body = exception.getResponse() as Record<string, unknown>;
    expect(body.statusCode).toBe(400);
    expect(body.error).toBe('Bad Request');
    expect(body.message).toBe('Annual leave is not available during probation.');
    expect(body.code).toBe('LEAVE_ANNUAL_BLOCKED_DURING_PROBATION');
    expect(body.field).toBe('leaveType');
    expect(body.params).toEqual({ probationEndDate: '2026-08-01' });
    expect(exception.getStatus()).toBe(400);
  });

  it('omits field and params when not provided', () => {
    const exception = new StructuredHttpException({
      status: HttpStatus.BAD_REQUEST,
      error: 'Bad Request',
      message: 'Date range is invalid.',
      code: 'LEAVE_DATE_RANGE_INVALID',
    });

    const body = exception.getResponse() as Record<string, unknown>;
    expect(body.code).toBe('LEAVE_DATE_RANGE_INVALID');
    expect('field' in body).toBe(false);
    expect('params' in body).toBe(false);
  });

  it('accepts generic codes without domain prefix', () => {
    expect(
      () =>
        new StructuredHttpException({
          status: HttpStatus.BAD_REQUEST,
          error: 'Bad Request',
          message: 'Validation failed.',
          code: 'VALIDATION_FAILED',
        }),
    ).not.toThrow();

    expect(
      () =>
        new StructuredHttpException({
          status: HttpStatus.INTERNAL_SERVER_ERROR,
          error: 'Internal Server Error',
          message: 'Something went wrong.',
          code: 'INTERNAL_ERROR',
        }),
    ).not.toThrow();
  });

  it('accepts REIMB_ and TRAVEL_ domain prefixes', () => {
    expect(
      () =>
        new StructuredHttpException({
          status: HttpStatus.BAD_REQUEST,
          error: 'Bad Request',
          message: 'Receipt missing.',
          code: 'REIMB_RECEIPT_MISSING',
        }),
    ).not.toThrow();

    expect(
      () =>
        new StructuredHttpException({
          status: HttpStatus.BAD_REQUEST,
          error: 'Bad Request',
          message: 'Destination required.',
          code: 'TRAVEL_DESTINATION_REQUIRED',
        }),
    ).not.toThrow();
  });

  it('accepts RECRUIT_ domain prefix', () => {
    expect(
      () =>
        new StructuredHttpException({
          status: HttpStatus.BAD_REQUEST,
          error: 'Bad Request',
          message: 'jobOpeningId is not a valid UUID.',
          code: 'RECRUIT_INVALID_JOB_OPENING',
          field: 'jobOpeningId',
        }),
    ).not.toThrow();
  });

  it('exposes code, field, and params as typed instance properties', () => {
    const exception = new StructuredHttpException({
      status: HttpStatus.BAD_REQUEST,
      error: 'Bad Request',
      message: 'Insufficient balance.',
      code: 'LEAVE_INSUFFICIENT_BALANCE',
      field: 'leaveType',
      params: { leaveType: 'annual', requested: 5, available: 2 },
    });

    expect(exception.code).toBe('LEAVE_INSUFFICIENT_BALANCE');
    expect(exception.field).toBe('leaveType');
    expect(exception.params).toEqual({ leaveType: 'annual', requested: 5, available: 2 });
  });
});

describe('StructuredHttpException — code validation', () => {
  it('rejects lowercase code', () => {
    expect(
      () =>
        new StructuredHttpException({
          status: HttpStatus.BAD_REQUEST,
          error: 'Bad Request',
          message: 'Error.',
          code: 'leave_date_range_invalid',
        }),
    ).toThrow(/SCREAMING_SNAKE/);
  });

  it('rejects code with leading digit', () => {
    expect(
      () =>
        new StructuredHttpException({
          status: HttpStatus.BAD_REQUEST,
          error: 'Bad Request',
          message: 'Error.',
          code: '1LEAVE_INVALID',
        }),
    ).toThrow();
  });

  it('rejects code with spaces', () => {
    expect(
      () =>
        new StructuredHttpException({
          status: HttpStatus.BAD_REQUEST,
          error: 'Bad Request',
          message: 'Error.',
          code: 'LEAVE INVALID',
        }),
    ).toThrow();
  });

  it('rejects unknown domain prefix that looks valid but is not allowed', () => {
    expect(
      () =>
        new StructuredHttpException({
          status: HttpStatus.BAD_REQUEST,
          error: 'Bad Request',
          message: 'Error.',
          code: 'PAYROLL_INSUFFICIENT_FUNDS',
        }),
    ).toThrow(/domain prefix/);
  });
});
