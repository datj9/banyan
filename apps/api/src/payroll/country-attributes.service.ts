// Reads the data-declared per-country attribute namespace
// (country_payroll_attributes) and validates candidate attribute values
// against it. Replaces the hardcoded VN_REGIONS / ID_PTKP arrays that used
// to live in admin/payroll-profiles.controller.ts.
//
// Invariant H2 (country-gating): getSchema() only ever returns the rows
// declared for the given country_code. Callers must build the `values` map
// from that country's schema keys, never from raw legacy columns — a VN
// employee must never be checked against ID's declared attributes, or the
// reverse. This service enforces H2 by construction: unknown keys (keys not
// declared for the queried country) are rejected as errors, not ignored.
//
// This service reads country_payroll_attributes only. It never reads or
// writes employee_payroll_attributes — that table is backfilled once by the
// migration and stays inert until a later MR wires a write path.

import { Inject, Injectable } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { countryPayrollAttributes } from '@/db/schema';
import type { ValidationError } from '@/payroll/payroll.validator';

export interface CountryAttribute {
  key: string;
  type: 'number' | 'enum' | 'bool';
  enumValues: string[] | null;
  required: boolean;
  label: string;
  displayOrder: number;
}

/** Narrow the jsonb enum_values column (typed `unknown` by drizzle) to string[] | null. */
function toEnumValues(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return value.every((entry): entry is string => typeof entry === 'string') ? value : null;
}

@Injectable()
export class CountryAttributesService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async getSchema(countryCode: string): Promise<CountryAttribute[]> {
    const rows = await this.db
      .select()
      .from(countryPayrollAttributes)
      .where(eq(countryPayrollAttributes.countryCode, countryCode))
      .orderBy(asc(countryPayrollAttributes.displayOrder));

    return rows.map((row) => ({
      key: row.key,
      type: row.type as CountryAttribute['type'],
      enumValues: toEnumValues(row.enumValues),
      required: row.required,
      label: row.label,
      displayOrder: row.displayOrder,
    }));
  }

  /** Pure — unit-testable without a DB. Returns [] when valid. */
  static validateAgainstSchema(
    schema: readonly CountryAttribute[],
    values: Readonly<Record<string, string>>,
  ): ValidationError[] {
    const errors: ValidationError[] = [];
    const declaredKeys = new Set(schema.map((attr) => attr.key));

    for (const key of Object.keys(values)) {
      if (!declaredKeys.has(key)) {
        errors.push({ path: key, message: 'is not a declared attribute for this country' });
      }
    }

    for (const attr of schema) {
      const value = values[attr.key];
      if (value === undefined) {
        if (attr.required) {
          errors.push({ path: attr.key, message: `"${attr.label}" is required` });
        }
        continue;
      }

      if (attr.type === 'enum') {
        const enumValues = attr.enumValues ?? [];
        if (!enumValues.includes(value)) {
          errors.push({
            path: attr.key,
            message: `value "${value}" is not one of: ${enumValues.join(', ')}`,
          });
        }
      } else if (attr.type === 'number') {
        if (value.trim().length === 0 || !Number.isFinite(Number(value))) {
          errors.push({ path: attr.key, message: `value "${value}" must be numeric` });
        }
      } else if (attr.type === 'bool') {
        if (value !== 'true' && value !== 'false') {
          errors.push({ path: attr.key, message: `value "${value}" must be "true" or "false"` });
        }
      }
    }

    return errors;
  }

  async validate(
    countryCode: string,
    values: Readonly<Record<string, string>>,
  ): Promise<ValidationError[]> {
    const schema = await this.getSchema(countryCode);
    return CountryAttributesService.validateAgainstSchema(schema, values);
  }
}
