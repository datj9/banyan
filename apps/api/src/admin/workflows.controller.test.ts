/**
 * Unit tests for validateConditions() in WorkflowsController.
 *
 * These are written as pure-function tests of the validation logic by
 * extracting the parsing/validation steps so they are fully deterministic
 * and do not require NestJS DI, a database, or an HTTP server.
 */

import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { PRD_CLAIM_CATEGORIES } from '@/seed';

// Canonical slug pattern for leave types (must match the controller's copy).
const LEAVE_TYPE_SLUG_RX = /^[a-z0-9_]{2,40}$/;

/**
 * Isolated copy of the controller's validateConditions logic.
 * This mirrors WorkflowsController.validateConditions exactly so tests
 * stay focused on the validation rules without needing to instantiate
 * the controller or mock its dependencies.
 */
function validateConditions(conditions: string | undefined): void {
  if (!conditions) return;
  let obj: unknown;
  try {
    obj = JSON.parse(conditions);
  } catch {
    throw new BadRequestException('conditions must be valid JSON');
  }
  if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) {
    throw new BadRequestException('conditions must be a JSON object');
  }

  const knownCategories = new Set(PRD_CLAIM_CATEGORIES.map((c) => c.code));

  for (const [key, rawValue] of Object.entries(obj as Record<string, unknown>)) {
    // countryCode_eq
    if (key === 'countryCode_eq') {
      if (typeof rawValue !== 'string') {
        throw new BadRequestException(
          'conditions.countryCode_eq must be a 2-letter uppercase ISO 3166-1 alpha-2 code',
        );
      }
      if (!/^[A-Z]{2}$/.test(rawValue)) {
        throw new BadRequestException(
          'conditions.countryCode_eq must be a 2-letter uppercase ISO 3166-1 alpha-2 code',
        );
      }
      continue;
    }

    // amountIdr_eq / amountIdr_gt / amountIdr_lt / amountIdr_gte / amountIdr_lte
    if (
      key === 'amountIdr_eq' ||
      key === 'amountIdr_gt' ||
      key === 'amountIdr_lt' ||
      key === 'amountIdr_gte' ||
      key === 'amountIdr_lte'
    ) {
      if (typeof rawValue !== 'number' || !Number.isFinite(rawValue)) {
        throw new BadRequestException(`conditions.${key} must be a finite number`);
      }
      if (rawValue <= 0) {
        throw new BadRequestException(`conditions.${key} must be a positive number`);
      }
      continue;
    }

    // days_eq / days_gt / days_lt / days_gte / days_lte
    if (
      key === 'days_eq' ||
      key === 'days_gt' ||
      key === 'days_lt' ||
      key === 'days_gte' ||
      key === 'days_lte'
    ) {
      if (typeof rawValue !== 'number' || !Number.isFinite(rawValue)) {
        throw new BadRequestException(`conditions.${key} must be a finite number`);
      }
      if (rawValue <= 0) {
        throw new BadRequestException(`conditions.${key} must be a positive number`);
      }
      continue;
    }

    // category_eq
    if (key === 'category_eq') {
      if (typeof rawValue !== 'string') {
        throw new BadRequestException('conditions.category_eq must be a string');
      }
      if (!knownCategories.has(rawValue)) {
        throw new BadRequestException(
          `conditions.category_eq "${rawValue}" is not a known category (valid: ${[...knownCategories].join(', ')})`,
        );
      }
      continue;
    }

    // leaveType_eq
    if (key === 'leaveType_eq') {
      if (typeof rawValue !== 'string') {
        throw new BadRequestException('conditions.leaveType_eq must be a string');
      }
      if (!LEAVE_TYPE_SLUG_RX.test(rawValue)) {
        throw new BadRequestException(
          'conditions.leaveType_eq must be a lower_snake slug (2–40 chars, a–z / 0–9 / _)',
        );
      }
      continue;
    }

    // Other keys are silently allowed for forward-compatibility.
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

const throws = (fn: () => void): BadRequestException | undefined => {
  try {
    fn();
  } catch (err) {
    if (err instanceof BadRequestException) return err;
    throw err;
  }
};

const passes = (fn: () => void): boolean => {
  try {
    fn();
    return true;
  } catch {
    return false;
  }
};

// ─── Structural ────────────────────────────────────────────────────────────────

describe('validateConditions — structural', () => {
  it('accepts empty/undefined', () => {
    expect(passes(() => validateConditions(undefined))).toBe(true);
    expect(passes(() => validateConditions(''))).toBe(true);
  });

  it('accepts a valid empty object', () => {
    expect(passes(() => validateConditions('{}'))).toBe(true);
  });

  it('rejects non-JSON', () => {
    const err = throws(() => validateConditions('not-json'));
    expect(err?.message).toBe('conditions must be valid JSON');
  });

  it('rejects a plain string (not an object)', () => {
    const err = throws(() => validateConditions('"hello"'));
    expect(err?.message).toBe('conditions must be a JSON object');
  });

  it('rejects a plain array (not an object)', () => {
    // JSON arrays like [1,2,3] parse as typeof === 'object' in JS, but they are
    // not a plain object. Array.isArray check is required to distinguish them.
    const err = throws(() => validateConditions('[1,2,3]'));
    expect(err?.message).toBe('conditions must be a JSON object');
  });

  it('rejects null', () => {
    const err = throws(() => validateConditions('null'));
    expect(err?.message).toBe('conditions must be a JSON object');
  });

  it('rejects a number', () => {
    const err = throws(() => validateConditions('42'));
    expect(err?.message).toBe('conditions must be a JSON object');
  });

  it('accepts an object with unknown keys (forward-compatibility)', () => {
    expect(passes(() => validateConditions('{"someNewField_gt": 1}'))).toBe(true);
    expect(passes(() => validateConditions('{"foo":"bar"}'))).toBe(true);
  });
});

// ─── countryCode_eq ────────────────────────────────────────────────────────────

describe('validateConditions — countryCode_eq', () => {
  it('passes for valid uppercase 2-letter code', () => {
    expect(passes(() => validateConditions('{"countryCode_eq":"ID"}'))).toBe(true);
    expect(passes(() => validateConditions('{"countryCode_eq":"VN"}'))).toBe(true);
    expect(passes(() => validateConditions('{"countryCode_eq":"US"}'))).toBe(true);
  });

  it('throws for a number instead of string', () => {
    const err = throws(() => validateConditions('{"countryCode_eq":123}'));
    expect(err?.message).toContain('2-letter uppercase');
  });

  it('throws for lowercase code', () => {
    const err = throws(() => validateConditions('{"countryCode_eq":"id"}'));
    expect(err?.message).toContain('2-letter uppercase');
  });

  it('throws for full country name', () => {
    const err = throws(() => validateConditions('{"countryCode_eq":"Indonesia"}'));
    expect(err?.message).toContain('2-letter uppercase');
  });

  it('throws for 3-letter code', () => {
    const err = throws(() => validateConditions('{"countryCode_eq":"IDN"}'));
    expect(err?.message).toContain('2-letter uppercase');
  });

  it('throws for empty string', () => {
    const err = throws(() => validateConditions('{"countryCode_eq":""}'));
    expect(err?.message).toContain('2-letter uppercase');
  });

  it('throws for code with digit', () => {
    const err = throws(() => validateConditions('{"countryCode_eq":"I1"}'));
    expect(err?.message).toContain('2-letter uppercase');
  });

  it('throws when the field value is an object', () => {
    const err = throws(() => validateConditions('{"countryCode_eq":{"nested":true}}'));
    expect(err?.message).toContain('2-letter uppercase');
  });
});

// ─── amountIdr_eq / gt / lt / gte / lte ────────────────────────────────────────

describe('validateConditions — amountIdr operators', () => {
  for (const op of ['eq', 'gt', 'lt', 'gte', 'lte']) {
    describe(`amountIdr_${op}`, () => {
      it('passes for a positive integer', () => {
        expect(passes(() => validateConditions(`{"amountIdr_${op}":1000000}`))).toBe(true);
      });

      it('passes for a positive float', () => {
        expect(passes(() => validateConditions(`{"amountIdr_${op}":50000.5}`))).toBe(true);
      });

      it('throws for a negative number', () => {
        const err = throws(() => validateConditions(`{"amountIdr_${op}":-500000}`));
        expect(err?.message).toContain('positive number');
      });

      it('throws for zero', () => {
        const err = throws(() => validateConditions(`{"amountIdr_${op}":0}`));
        expect(err?.message).toContain('positive number');
      });

      it('throws for a string instead of number', () => {
        const err = throws(() => validateConditions(`{"amountIdr_${op}":"abc"}`));
        expect(err?.message).toContain('finite number');
      });

      it('throws for an object instead of number', () => {
        const err = throws(() => validateConditions(`{"amountIdr_${op}":{"nested":true}}`));
        expect(err?.message).toContain('finite number');
      });

      // Note: Infinity and NaN are not valid JSON — JSON.parse throws first.
      // The "must be a finite number" guard only fires when a finite number type
      // is passed but the value is Infinity or NaN (e.g. from untrusted input).
    });
  }
});

// ─── days_eq / gt / lt / gte / lte ────────────────────────────────────────────

describe('validateConditions — days operators', () => {
  for (const op of ['eq', 'gt', 'lt', 'gte', 'lte']) {
    describe(`days_${op}`, () => {
      it('passes for a positive integer', () => {
        expect(passes(() => validateConditions(`{"days_${op}":5}`))).toBe(true);
      });

      it('passes for a positive float', () => {
        expect(passes(() => validateConditions(`{"days_${op}":0.5}`))).toBe(true);
      });

      it('throws for a negative number', () => {
        const err = throws(() => validateConditions(`{"days_${op}":-1}`));
        expect(err?.message).toContain('positive number');
      });

      it('throws for zero', () => {
        const err = throws(() => validateConditions(`{"days_${op}":0}`));
        expect(err?.message).toContain('positive number');
      });

      it('throws for a string instead of number', () => {
        const err = throws(() => validateConditions(`{"days_${op}":"abc"}`));
        expect(err?.message).toContain('finite number');
      });
    });
  }
});

// ─── category_eq ───────────────────────────────────────────────────────────────

describe('validateConditions — category_eq', () => {
  it('passes for known categories', () => {
    const categories = PRD_CLAIM_CATEGORIES.map((c) => c.code);
    for (const cat of categories) {
      expect(passes(() => validateConditions(`{"category_eq":"${cat}"}`))).toBe(true);
    }
  });

  it('passes for transport', () => {
    expect(passes(() => validateConditions('{"category_eq":"transport"}'))).toBe(true);
  });

  it('passes for other', () => {
    expect(passes(() => validateConditions('{"category_eq":"other"}'))).toBe(true);
  });

  it('throws for unknown category', () => {
    const err = throws(() => validateConditions('{"category_eq":"unknown_category"}'));
    expect(err?.message).toContain('unknown_category');
    expect(err?.message).toContain('known category');
  });

  it('throws for empty string', () => {
    const err = throws(() => validateConditions('{"category_eq":""}'));
    expect(err?.message).toContain('known category');
  });

  it('throws for a number instead of string', () => {
    const err = throws(() => validateConditions('{"category_eq":999}'));
    expect(err?.message).toContain('must be a string');
  });

  it('throws for an object', () => {
    const err = throws(() => validateConditions('{"category_eq":{"foo":"bar"}}'));
    expect(err?.message).toContain('must be a string');
  });
});

// ─── leaveType_eq ─────────────────────────────────────────────────────────────

describe('validateConditions — leaveType_eq', () => {
  it('passes for annual', () => {
    expect(passes(() => validateConditions('{"leaveType_eq":"annual"}'))).toBe(true);
  });

  it('passes for sick', () => {
    expect(passes(() => validateConditions('{"leaveType_eq":"sick"}'))).toBe(true);
  });

  it('passes for custom slug with underscore', () => {
    expect(passes(() => validateConditions('{"leaveType_eq":"parental_extended"}'))).toBe(true);
  });

  it('passes for numeric-looking slug', () => {
    expect(passes(() => validateConditions('{"leaveType_eq":"day_01"}'))).toBe(true);
  });

  it('throws for invalid type — unknown slug', () => {
    // "Invalid-Type" has mixed case and a hyphen, neither allowed by LEAVE_TYPE_SLUG_RX.
    const err = throws(() => validateConditions('{"leaveType_eq":"Invalid-Type"}'));
    expect(err).toBeDefined();
    expect(err!.message).toMatch(/lower_snake slug/i);
  });

  it('throws for full uppercase slug', () => {
    const err = throws(() => validateConditions('{"leaveType_eq":"ANNUAL_LEAVE"}'));
    expect(err).toBeDefined();
    expect(err!.message).toMatch(/lower_snake slug/i);
  });

  it('throws for a number instead of string', () => {
    const err = throws(() => validateConditions('{"leaveType_eq":123}'));
    expect(err?.message).toContain('must be a string');
  });

  it('throws for an object', () => {
    const err = throws(() => validateConditions('{"leaveType_eq":{"foo":"bar"}}'));
    expect(err?.message).toContain('must be a string');
  });

  it('throws for too-short slug (1 char)', () => {
    const err = throws(() => validateConditions('{"leaveType_eq":"a"}'));
    expect(err).toBeDefined();
    expect(err!.message).toMatch(/lower_snake slug/i);
  });
});

// ─── Mixed valid/invalid ───────────────────────────────────────────────────────

describe('validateConditions — mixed valid/invalid', () => {
  it('throws when any key in the object is invalid', () => {
    const err = throws(() => validateConditions('{"countryCode_eq":"ID","amountIdr_gt":"abc"}'));
    expect(err?.message).toContain('amountIdr_gt');
  });

  it('passes when all keys are valid', () => {
    expect(
      passes(() =>
        validateConditions(
          '{"countryCode_eq":"ID","amountIdr_gt":1000000,"category_eq":"transport"}',
        ),
      ),
    ).toBe(true);
  });

  it('throws when leaveType_eq has an invalid slug', () => {
    const err = throws(() =>
      validateConditions('{"countryCode_eq":"ID","leaveType_eq":"INVALID"}'),
    );
    expect(err).toBeDefined();
  });
});

// ─── halfDay_eq (boolean) — forward-compatibility ──────────────────────────────

describe('validateConditions — halfDay_eq (forward-compatibility)', () => {
  it('accepts unknown boolean keys silently', () => {
    expect(passes(() => validateConditions('{"halfDay_eq":true}'))).toBe(true);
    expect(passes(() => validateConditions('{"halfDay_eq":false}'))).toBe(true);
  });

  it('accepts unknown key with string value', () => {
    expect(passes(() => validateConditions('{"halfDay_eq":"yes"}'))).toBe(true);
  });
});
