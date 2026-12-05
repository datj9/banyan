import { describe, it, expect } from 'vitest';
import { generatePayslipPassword } from '@/payroll/payslip-password';

const UPPERCASE_RE = /[A-Z]/;
const LOWERCASE_RE = /[a-z]/;
const DIGIT_RE = /[0-9]/;
const SPECIAL_RE = /[!@#$%^&*()\-_=+[\]{}|;:,.<>?]/;

describe('generatePayslipPassword', () => {
  it('produces a password of the default length (32)', () => {
    const password = generatePayslipPassword();
    expect(password).toHaveLength(32);
  });

  it('respects a custom length', () => {
    expect(generatePayslipPassword(16)).toHaveLength(16);
    expect(generatePayslipPassword(64)).toHaveLength(64);
  });

  it('contains at least one uppercase letter', () => {
    const password = generatePayslipPassword();
    expect(UPPERCASE_RE.test(password)).toBe(true);
  });

  it('contains at least one lowercase letter', () => {
    const password = generatePayslipPassword();
    expect(LOWERCASE_RE.test(password)).toBe(true);
  });

  it('contains at least one digit', () => {
    const password = generatePayslipPassword();
    expect(DIGIT_RE.test(password)).toBe(true);
  });

  it('contains at least one special character', () => {
    const password = generatePayslipPassword();
    expect(SPECIAL_RE.test(password)).toBe(true);
  });

  it('all 4 character classes present in every generated password (sampled 20 times)', () => {
    for (let i = 0; i < 20; i++) {
      const pw = generatePayslipPassword();
      expect(UPPERCASE_RE.test(pw)).toBe(true);
      expect(LOWERCASE_RE.test(pw)).toBe(true);
      expect(DIGIT_RE.test(pw)).toBe(true);
      expect(SPECIAL_RE.test(pw)).toBe(true);
    }
  });

  it('generates 1000 distinct passwords (collision-free distribution)', () => {
    const passwords = new Set(Array.from({ length: 1000 }, () => generatePayslipPassword()));
    expect(passwords.size).toBe(1000);
  });

  it('throws RangeError when length is less than 4', () => {
    expect(() => generatePayslipPassword(3)).toThrow(RangeError);
    expect(() => generatePayslipPassword(0)).toThrow(RangeError);
  });

  it('produces a password of exactly length 4 (minimum valid)', () => {
    const pw = generatePayslipPassword(4);
    expect(pw).toHaveLength(4);
    // All 4 classes must still be present at minimum length.
    expect(UPPERCASE_RE.test(pw)).toBe(true);
    expect(LOWERCASE_RE.test(pw)).toBe(true);
    expect(DIGIT_RE.test(pw)).toBe(true);
    expect(SPECIAL_RE.test(pw)).toBe(true);
  });
});
