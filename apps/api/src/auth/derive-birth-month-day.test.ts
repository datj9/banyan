import { describe, it, expect } from 'vitest';
import { deriveBirthMonthDay } from '@/auth/auth.service';

// HR-42: DOB is encrypted at rest, but the company birthday calendar needs the
// month + day in the clear. deriveBirthMonthDay extracts only those two parts
// (never the age-revealing year) for the non-PII birth_month/birth_day columns.
describe('deriveBirthMonthDay', () => {
  it('extracts month and day from a valid ISO date', () => {
    expect(deriveBirthMonthDay('1990-01-15')).toEqual({ birthMonth: 1, birthDay: 15 });
  });

  it('extracts month and day from an ISO datetime, ignoring time and year', () => {
    expect(deriveBirthMonthDay('1985-12-31T00:00:00.000Z')).toEqual({
      birthMonth: 12,
      birthDay: 31,
    });
  });

  it('returns null parts for null', () => {
    expect(deriveBirthMonthDay(null)).toEqual({ birthMonth: null, birthDay: null });
  });

  it('returns null parts for undefined', () => {
    expect(deriveBirthMonthDay(undefined)).toEqual({ birthMonth: null, birthDay: null });
  });

  it('returns null parts for an empty string', () => {
    expect(deriveBirthMonthDay('')).toEqual({ birthMonth: null, birthDay: null });
  });

  it('returns null parts for an unparseable value', () => {
    expect(deriveBirthMonthDay('not-a-date')).toEqual({ birthMonth: null, birthDay: null });
  });

  it('rejects an out-of-range month', () => {
    expect(deriveBirthMonthDay('1990-13-15')).toEqual({ birthMonth: null, birthDay: null });
  });

  it('rejects an out-of-range day', () => {
    expect(deriveBirthMonthDay('1990-06-00')).toEqual({ birthMonth: null, birthDay: null });
  });
});
