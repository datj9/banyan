import { describe, it, expect } from 'vitest';
import { ApiError, getUserMessage, interpolate, resolveErrorMessage } from '@/lib/errors';
import { hasOwnTranslation, makeT, type Lang } from '@/lib/i18n';

// ── ApiError structured field parsing ─────────────────────────────────────────

describe('ApiError — parsing structured fields from JSON body', () => {
  it('parses code, field, and params from a valid JSON body string', () => {
    const body = JSON.stringify({
      statusCode: 400,
      error: 'Bad Request',
      message: 'Annual leave blocked during probation.',
      code: 'LEAVE_ANNUAL_BLOCKED_DURING_PROBATION',
      field: 'leaveType',
      params: { probationEndDate: '2026-08-01' },
    });

    const error = new ApiError(400, body);
    expect(error.code).toBe('LEAVE_ANNUAL_BLOCKED_DURING_PROBATION');
    expect(error.field).toBe('leaveType');
    expect(error.params?.probationEndDate).toBe('2026-08-01');
  });

  it('parses code without field or params', () => {
    const body = JSON.stringify({
      statusCode: 400,
      code: 'LEAVE_DATE_RANGE_INVALID',
      message: 'endDate must be on or after startDate',
    });

    const error = new ApiError(400, body);
    expect(error.code).toBe('LEAVE_DATE_RANGE_INVALID');
    expect(error.field).toBeUndefined();
    expect(error.params).toBeUndefined();
  });

  it('silently no-ops on a non-JSON body (e.g. nginx 502 plaintext)', () => {
    const error = new ApiError(502, 'Bad Gateway');
    expect(error.code).toBeUndefined();
    expect(error.field).toBeUndefined();
    expect(error.params).toBeUndefined();
    expect(error.status).toBe(502);
  });

  it('silently no-ops on an empty body', () => {
    const error = new ApiError(500, '');
    expect(error.code).toBeUndefined();
  });

  it('parses fields from pre-parsed body (4th constructor arg)', () => {
    const parsedBody = {
      statusCode: 400,
      code: 'LEAVE_INSUFFICIENT_BALANCE',
      field: 'leaveType',
      params: { leaveType: 'annual', requested: 5, available: 2 },
      message: 'Insufficient balance',
    };

    const error = new ApiError(400, '{}', undefined, parsedBody);
    expect(error.code).toBe('LEAVE_INSUFFICIENT_BALANCE');
    expect(error.field).toBe('leaveType');
    expect(error.params?.leaveType).toBe('annual');
    expect(error.params?.requested).toBe(5);
    expect(error.params?.available).toBe(2);
  });

  it('userMessage defaults to status-mapped key when no override provided', () => {
    const error = new ApiError(400, '{}');
    expect(error.userMessage).toBe('invalidRequest');
  });

  it('userMessage uses override when explicitly provided', () => {
    const error = new ApiError(401, 'Login failed', 'errorLoginFailed');
    expect(error.userMessage).toBe('errorLoginFailed');
  });
});

// ── interpolate ───────────────────────────────────────────────────────────────

describe('interpolate', () => {
  it('replaces a named token with the matching param value', () => {
    const result = interpolate('Your probation ends on {probationEndDate}.', {
      probationEndDate: '2026-08-01',
    });
    expect(result).toBe('Your probation ends on 2026-08-01.');
  });

  it('replaces multiple tokens', () => {
    const result = interpolate('Requested {requested} day(s), available {available}.', {
      requested: 5,
      available: 2,
    });
    expect(result).toBe('Requested 5 day(s), available 2.');
  });

  it('leaves unknown tokens intact instead of throwing', () => {
    const result = interpolate('Hello {name}, you have {count} messages.', { name: 'Alice' });
    expect(result).toBe('Hello Alice, you have {count} messages.');
  });

  it('returns template unchanged when params is undefined', () => {
    const result = interpolate('No params here {foo}.');
    expect(result).toBe('No params here {foo}.');
  });

  it('replaces null param with empty string', () => {
    const result = interpolate('Value: {val}.', { val: null });
    expect(result).toBe('Value: .');
  });

  it('handles boolean param values', () => {
    const result = interpolate('Active: {isActive}', { isActive: true });
    expect(result).toBe('Active: true');
  });
});

// ── resolveErrorMessage fallback chain ────────────────────────────────────────

describe('resolveErrorMessage — fallback chain (grill §US-1)', () => {
  const makeT = (known: Record<string, string>) => (key: string) => known[key] ?? key;

  it('layer 1: known code → returns i18n translation with interpolated params', () => {
    const t = makeT({
      errors_LEAVE_ANNUAL_BLOCKED_DURING_PROBATION:
        'Annual leave is not available until {probationEndDate}.',
    });

    const body = JSON.stringify({
      code: 'LEAVE_ANNUAL_BLOCKED_DURING_PROBATION',
      field: 'leaveType',
      params: { probationEndDate: '2026-08-01' },
      message: 'Annual leave not available during probation period',
    });
    const error = new ApiError(400, body);
    const result = resolveErrorMessage(error, t);

    expect(result.text).toBe('Annual leave is not available until 2026-08-01.');
    expect(result.field).toBe('leaveType');
  });

  it('layer 2: unknown code → falls back to backend message string', () => {
    const t = makeT({}); // no keys known

    const body = JSON.stringify({
      code: 'UNKNOWN_FUTURE_CODE',
      message: 'Something specific from the backend',
    });
    const error = new ApiError(400, body);
    const result = resolveErrorMessage(error, t);

    expect(result.text).toBe('Something specific from the backend');
  });

  it('layer 3: no code, no usable message → falls back to caller fallback', () => {
    const t = makeT({});

    // Non-JSON body — no code, no parseable message
    const error = new ApiError(502, 'Bad Gateway');
    const result = resolveErrorMessage(error, t, 'Custom fallback text');

    expect(result.text).toBe('Custom fallback text');
  });

  it('layer 4: no code, no message, no fallback → falls back to unexpectedError', () => {
    const t = makeT({ unexpectedError: 'An unexpected error occurred.' });

    const error = new ApiError(502, 'Bad Gateway');
    const result = resolveErrorMessage(error, t);

    expect(result.text).toBe('An unexpected error occurred.');
  });

  it('returns no field when code is unknown and backend message used', () => {
    const t = makeT({});
    const body = JSON.stringify({
      code: 'UNKNOWN_CODE',
      message: 'Backend message',
    });
    const error = new ApiError(400, body);
    const result = resolveErrorMessage(error, t);

    // field is only propagated when code is resolved (layer 1)
    expect(result.field).toBe(undefined);
  });

  it('handles non-ApiError gracefully — uses fallback', () => {
    const t = makeT({ unexpectedError: 'Unexpected.' });
    const result = resolveErrorMessage(new Error('plain error'), t, 'Fallback text');
    expect(result.text).toBe('Fallback text');
  });

  it('handles non-ApiError with no fallback — uses unexpectedError', () => {
    const t = makeT({ unexpectedError: 'Unexpected.' });
    const result = resolveErrorMessage(new Error('plain error'), t);
    expect(result.text).toBe('Unexpected.');
  });
});

// ── getUserMessage legacy helper ──────────────────────────────────────────────

describe('getUserMessage — structured code translation with context fallback', () => {
  const makeT = (known: Record<string, string>) => (key: string) => known[key] ?? key;

  it('uses translated structured code when present', () => {
    const t = makeT({
      errors_RECRUIT_INVALID_JOB_OPENING: 'Select a valid job opening.',
      invalidRequest: 'Invalid request.',
    });
    const error = new ApiError(
      400,
      JSON.stringify({
        code: 'RECRUIT_INVALID_JOB_OPENING',
        message: 'jobOpeningId does not reference an existing job opening',
      }),
    );

    expect(getUserMessage(error, t, 'Failed to save.')).toBe('Select a valid job opening.');
  });

  it('preserves caller context when no translated code exists', () => {
    const t = makeT({ invalidRequest: 'Invalid request.' });
    const error = new ApiError(
      400,
      JSON.stringify({ message: 'technical backend message', code: 'UNKNOWN_CODE' }),
    );

    expect(getUserMessage(error, t, 'Failed to save.')).toBe('Failed to save.');
  });

  it('preserves explicit login override when backend auth response is generic', () => {
    const t = makeT({ errorLoginFailed: 'Invalid email or password.' });
    const error = new ApiError(
      401,
      JSON.stringify({ statusCode: 401, message: 'Authentication required.' }),
      'errorLoginFailed',
    );

    expect(getUserMessage(error, t)).toBe('Invalid email or password.');
  });
});

describe('i18n — structured API error coverage', () => {
  const structuredCodes = [
    'INTERNAL_CONFLICT',
    'INTERNAL_ERROR',
    'VALIDATION_FAILED',
    'UPLOAD_MIME_INVALID',
    'LEAVE_ANNUAL_BLOCKED_DURING_PROBATION',
    'LEAVE_ATTACHMENT_BLOCKED_BY_STATUS',
    'LEAVE_ATTACHMENT_FILE_REQUIRED',
    'LEAVE_ATTACHMENT_MIME_INVALID',
    'LEAVE_ATTACHMENT_NOT_FOUND',
    'LEAVE_DATE_RANGE_INVALID',
    'LEAVE_HALF_DAY_SPAN_INVALID',
    'LEAVE_HOLIDAY_ONLY_INVALID',
    'LEAVE_INSUFFICIENT_BALANCE',
    'LEAVE_NOT_FOUND',
    'LEAVE_OVERLAPPING_REQUEST',
    'LEAVE_RANGE_TOO_LARGE',
    'LEAVE_REPORT_DATE_RANGE_INVALID',
    'REIMB_CURRENCY_NOT_SUPPORTED',
    'REIMB_FX_RATE_MISSING',
    'REIMB_HOME_CURRENCY_UNRESOLVED',
    'REIMB_RECEIPT_MISSING',
    'REIMB_REPORT_DATE_RANGE_INVALID',
    'REIMB_REPORT_TOO_LARGE',
    'RECRUIT_ACTIVATE_NEEDS_EMPLOYMENT',
    'RECRUIT_ACTIVATE_NEEDS_PAYROLL',
    'RECRUIT_FEEDBACK_EMPTY',
    'RECRUIT_FEEDBACK_INCOMPLETE',
    'RECRUIT_INTERVIEWER_IS_CANDIDATE',
    'RECRUIT_INVALID_ACTOR',
    'RECRUIT_INVALID_JOB_OPENING',
    'RECRUIT_INVALID_REFERENCE',
    'RECRUIT_OFFER_NO_SEQUENCE',
    'RECRUIT_OFFER_ROUNDS_PENDING',
    'RECRUIT_REJECT_NEEDS_OVERRIDE',
    'RECRUIT_SCHEMA_NOT_READY',
    'TRAVEL_DESTINATION_REQUIRED',
    'TRAVEL_LINE_NOT_DRAFT',
    'TRAVEL_LINE_NOT_OWNED',
    'TRAVEL_SETTLEMENT_EMPTY',
    'TRAVEL_TRIP_NOT_APPROVED',
    'TRAVEL_TRIP_NOT_ENDED',
  ];

  it.each(['en', 'id', 'vi'] satisfies Lang[])(
    'has translations for every structured code in %s',
    (lang) => {
      const t = makeT(lang);
      for (const code of structuredCodes) {
        const key = `errors_${code}`;
        expect(hasOwnTranslation(lang, key), key).toBe(true);
        expect(t(key), key).not.toBe(key);
      }
    },
  );
});
