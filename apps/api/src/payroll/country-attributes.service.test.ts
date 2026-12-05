// Unit tests for CountryAttributesService.validateAgainstSchema — pure,
// no DB. getSchema()/validate() are thin drizzle reads exercised at the
// integration level via the existing profile-upsert flow.

import { describe, it, expect } from 'vitest';
import {
  CountryAttributesService,
  type CountryAttribute,
} from '@/payroll/country-attributes.service';

const ID_SCHEMA: CountryAttribute[] = [
  {
    key: 'ptkp_status',
    type: 'enum',
    enumValues: ['TK/0', 'TK/1', 'TK/2', 'TK/3', 'K/0', 'K/1', 'K/2', 'K/3', 'K/4'],
    required: true,
    label: 'PTKP status',
    displayOrder: 10,
  },
  {
    key: 'dependents',
    type: 'number',
    enumValues: null,
    required: false,
    label: 'Dependents',
    displayOrder: 20,
  },
];

const VN_SCHEMA: CountryAttribute[] = [
  {
    key: 'region_code',
    type: 'enum',
    enumValues: ['I', 'II', 'III', 'IV'],
    required: true,
    label: 'Region',
    displayOrder: 10,
  },
  {
    key: 'dependents',
    type: 'number',
    enumValues: null,
    required: false,
    label: 'Dependents',
    displayOrder: 20,
  },
];

describe('CountryAttributesService.validateAgainstSchema', () => {
  it('accepts a valid ID ptkp_status', () => {
    const errors = CountryAttributesService.validateAgainstSchema(ID_SCHEMA, {
      ptkp_status: 'K/2',
    });
    expect(errors).toEqual([]);
  });

  it('rejects an ID ptkp_status not in the declared enum', () => {
    const errors = CountryAttributesService.validateAgainstSchema(ID_SCHEMA, {
      ptkp_status: 'K/9',
    });
    expect(errors).toEqual([
      {
        path: 'ptkp_status',
        message: 'value "K/9" is not one of: TK/0, TK/1, TK/2, TK/3, K/0, K/1, K/2, K/3, K/4',
      },
    ]);
  });

  it('accepts a valid VN region_code', () => {
    const errors = CountryAttributesService.validateAgainstSchema(VN_SCHEMA, {
      region_code: 'III',
    });
    expect(errors).toEqual([]);
  });

  it('rejects a VN region_code not in the declared enum', () => {
    const errors = CountryAttributesService.validateAgainstSchema(VN_SCHEMA, {
      region_code: 'Region 1',
    });
    expect(errors).toEqual([
      { path: 'region_code', message: 'value "Region 1" is not one of: I, II, III, IV' },
    ]);
  });

  it('rejects a key not declared for the queried country (H2 gating)', () => {
    // A VN employee's ptkp_status must never be validated as a declared VN
    // attribute — it isn't in VN_SCHEMA, so it comes back as unknown.
    const errors = CountryAttributesService.validateAgainstSchema(VN_SCHEMA, {
      ptkp_status: 'TK/0',
      region_code: 'I',
    });
    expect(errors).toEqual([
      { path: 'ptkp_status', message: 'is not a declared attribute for this country' },
    ]);
  });

  it('flags a missing required attribute', () => {
    const errors = CountryAttributesService.validateAgainstSchema(ID_SCHEMA, {});
    expect(errors).toEqual([{ path: 'ptkp_status', message: '"PTKP status" is required' }]);
  });

  it('does not flag a missing optional attribute', () => {
    const errors = CountryAttributesService.validateAgainstSchema(ID_SCHEMA, {
      ptkp_status: 'TK/0',
    });
    expect(errors).toEqual([]);
  });

  it('rejects a non-numeric value for a number attribute', () => {
    const errors = CountryAttributesService.validateAgainstSchema(ID_SCHEMA, {
      ptkp_status: 'TK/0',
      dependents: 'two',
    });
    expect(errors).toEqual([{ path: 'dependents', message: 'value "two" must be numeric' }]);
  });

  it('accepts a numeric string for a number attribute', () => {
    const errors = CountryAttributesService.validateAgainstSchema(ID_SCHEMA, {
      ptkp_status: 'TK/0',
      dependents: '2',
    });
    expect(errors).toEqual([]);
  });

  it('rejects a non-boolean value for a bool attribute', () => {
    const boolSchema: CountryAttribute[] = [
      {
        key: 'is_foreign',
        type: 'bool',
        enumValues: null,
        required: false,
        label: 'Foreign',
        displayOrder: 30,
      },
    ];
    const errors = CountryAttributesService.validateAgainstSchema(boolSchema, {
      is_foreign: 'yes',
    });
    expect(errors).toEqual([
      { path: 'is_foreign', message: 'value "yes" must be "true" or "false"' },
    ]);
  });

  it('accepts "true" and "false" for a bool attribute', () => {
    const boolSchema: CountryAttribute[] = [
      {
        key: 'is_foreign',
        type: 'bool',
        enumValues: null,
        required: false,
        label: 'Foreign',
        displayOrder: 30,
      },
    ];
    expect(
      CountryAttributesService.validateAgainstSchema(boolSchema, { is_foreign: 'true' }),
    ).toEqual([]);
    expect(
      CountryAttributesService.validateAgainstSchema(boolSchema, { is_foreign: 'false' }),
    ).toEqual([]);
  });

  it('returns [] for an empty schema and empty values', () => {
    expect(CountryAttributesService.validateAgainstSchema([], {})).toEqual([]);
  });
});
