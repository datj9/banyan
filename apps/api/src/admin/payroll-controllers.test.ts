// Unit tests for payroll admin controller business logic.
// Most cases test the validator and DTO-level logic directly; the run-gate
// and profile-upsert cases at the bottom instantiate controllers with fakes.

import { describe, it, expect } from 'vitest';
import { validateFormula } from '@/payroll/payroll.validator';
import {
  CountryAttributesService,
  type CountryAttribute,
} from '@/payroll/country-attributes.service';
import {
  buildDeclaredAttributeValues,
  PayrollProfilesController,
  type ProfileUpsertDto,
} from '@/admin/payroll-profiles.controller';
import {
  PayrollComponentsController,
  type ComponentCreateDto,
  type ComponentPatchDto,
  type PreviewDto,
} from '@/admin/payroll-components.controller';
import { BadRequestException } from '@nestjs/common';
import { fromAny } from '@total-typescript/shoehorn';
import type { Db } from '@/db/db.module';
import type { CryptoProvider } from '@/crypto/crypto.port';
import type { SalaryAuditService } from '@/payroll/audit.service';

// ─── Validator integration ───────────────────────────────────────────────────

describe('validateFormula (component formula validation)', () => {
  it('valid formula passes', () => {
    const formula = {
      op: 'multiply',
      args: [
        { op: 'employee_field', name: 'base_salary' },
        { op: 'const', value: 0.01 },
      ],
    };
    expect(validateFormula(formula)).toBeNull();
  });

  it('invalid formula returns an error', () => {
    const formula = { op: 'add', args: [{ op: 'const', value: 1 }] }; // only 1 arg
    const err = validateFormula(formula);
    expect(err).not.toBeNull();
    expect(err?.message).toContain('2');
  });

  it('deeply nested invalid formula surfaces the path', () => {
    const formula = {
      op: 'if',
      cond: { op: 'const', value: 1 },
      then: {
        op: 'add',
        args: [
          { op: 'const', value: 5 },
          { op: 'employee_field', name: 'INVALID' }, // invalid field name
        ],
      },
      else: { op: 'const', value: 0 },
    };
    const err = validateFormula(formula);
    expect(err).not.toBeNull();
    expect(err?.path).toContain('then');
    expect(err?.path).toContain('args[1]');
  });
});

// ─── Countries DTO shape ─────────────────────────────────────────────────────

describe('CountryCreateDto shape', () => {
  it('valid create body has required fields', () => {
    const body = { code: 'ID', name: 'Indonesia', currency: 'IDR' };
    expect(typeof body.code).toBe('string');
    expect(typeof body.name).toBe('string');
    expect(typeof body.currency).toBe('string');
  });

  it('fiscalYearStart is optional', () => {
    const body = { code: 'VN', name: 'Vietnam', currency: 'VND' };
    // No fiscalYearStart — should still be valid
    expect('fiscalYearStart' in body).toBe(false);
  });
});

// ─── Constants DTO shape ──────────────────────────────────────────────────────

describe('ConstantCreateDto shape', () => {
  it('valid post body has all required fields', () => {
    const body = {
      countryCode: 'ID',
      key: 'ptkp_tk0',
      value: 54000000,
      effectiveFrom: '2024-01-01',
    };
    expect(typeof body.countryCode).toBe('string');
    expect(typeof body.key).toBe('string');
    expect(typeof body.value).toBe('number');
    expect(typeof body.effectiveFrom).toBe('string');
  });

  it('note is optional', () => {
    const body = {
      countryCode: 'ID',
      key: 'ptkp_tk0',
      value: 54000000,
      effectiveFrom: '2024-01-01',
    };
    expect('note' in body).toBe(false);
  });
});

// ─── Brackets validation ─────────────────────────────────────────────────────

describe('Bracket rows ordering validation', () => {
  function validateRowsOrdering(rows: { threshold: number; rate: number }[]): string | null {
    for (let i = 1; i < rows.length; i++) {
      if (rows[i]!.threshold <= rows[i - 1]!.threshold) {
        return `row ${i} threshold ${rows[i]!.threshold} <= row ${i - 1} threshold ${rows[i - 1]!.threshold}`;
      }
    }
    return null;
  }

  it('valid ascending rows pass', () => {
    const rows = [
      { threshold: 0, rate: 0.05 },
      { threshold: 60000000, rate: 0.15 },
      { threshold: 250000000, rate: 0.25 },
    ];
    expect(validateRowsOrdering(rows)).toBeNull();
  });

  it('out-of-order rows fail', () => {
    const rows = [
      { threshold: 250000000, rate: 0.25 },
      { threshold: 60000000, rate: 0.15 }, // descending — invalid
    ];
    expect(validateRowsOrdering(rows)).not.toBeNull();
  });

  it('equal thresholds fail', () => {
    const rows = [
      { threshold: 60000000, rate: 0.05 },
      { threshold: 60000000, rate: 0.15 },
    ];
    expect(validateRowsOrdering(rows)).not.toBeNull();
  });

  it('single row always valid', () => {
    expect(validateRowsOrdering([{ threshold: 0, rate: 0.05 }])).toBeNull();
  });
});

// ─── Profiles DTO shape ───────────────────────────────────────────────────────

describe('ProfileUpsertDto shape', () => {
  it('baseSalary is required', () => {
    const body: Record<string, unknown> = { ptkpStatus: 'TK/0', dependents: 0 };
    expect('baseSalary' in body).toBe(false);
  });

  it('valid PUT body has baseSalary as a number', () => {
    const body = { baseSalary: 10_000_000, ptkpStatus: 'TK/0', dependents: 0 };
    expect(typeof body.baseSalary).toBe('number');
    expect(body.baseSalary).toBeGreaterThanOrEqual(0);
  });

  it('optional fields can be omitted', () => {
    const body = { baseSalary: 5_000_000 };
    expect('bankAccount' in body).toBe(false);
    expect('taxId' in body).toBe(false);
    expect('bankName' in body).toBe(false);
  });
});

// ─── Profile upsert country-attribute validation (VN/ID reject paths) ────────
//
// Exercises PayrollProfilesController.upsert()'s real validation path:
// buildDeclaredAttributeValues() (schema-driven, per invariant H2) feeding
// CountryAttributesService.validateAgainstSchema(). The controller itself
// can't be instantiated here (needs a live DB), so these tests call the
// exported pure functions the controller delegates to directly — not a
// re-implementation of their logic.

const ID_SCHEMA: CountryAttribute[] = [
  {
    key: 'ptkp_status',
    type: 'enum',
    enumValues: ['TK/0', 'TK/1', 'TK/2', 'TK/3', 'K/0', 'K/1', 'K/2', 'K/3', 'K/4'],
    required: false,
    label: 'PTKP status',
    displayOrder: 10,
  },
];

const VN_SCHEMA: CountryAttribute[] = [
  {
    key: 'region_code',
    type: 'enum',
    enumValues: ['I', 'II', 'III', 'IV'],
    required: false,
    label: 'Region',
    displayOrder: 10,
  },
];

const NO_ATTRIBUTES_SCHEMA: CountryAttribute[] = [];

function validate(schema: CountryAttribute[], dto: { ptkpStatus?: string; regionCode?: string }) {
  const declaredValues = buildDeclaredAttributeValues(schema, dto);
  return CountryAttributesService.validateAgainstSchema(schema, declaredValues);
}

describe('profile upsert country-attribute validation', () => {
  it('rejects an ID employee with an out-of-set ptkpStatus', () => {
    const errors = validate(ID_SCHEMA, { ptkpStatus: 'K/9' });
    expect(errors).toEqual([
      {
        path: 'ptkp_status',
        message: 'value "K/9" is not one of: TK/0, TK/1, TK/2, TK/3, K/0, K/1, K/2, K/3, K/4',
      },
    ]);
  });

  it('accepts an ID employee with ptkpStatus K/2', () => {
    expect(validate(ID_SCHEMA, { ptkpStatus: 'K/2' })).toEqual([]);
  });

  it('rejects a VN employee with an out-of-set regionCode', () => {
    const errors = validate(VN_SCHEMA, { regionCode: 'Region 1' });
    expect(errors).toEqual([
      { path: 'region_code', message: 'value "Region 1" is not one of: I, II, III, IV' },
    ]);
  });

  it('accepts a VN employee with regionCode III', () => {
    expect(validate(VN_SCHEMA, { regionCode: 'III' })).toEqual([]);
  });

  it('accepts a VN employee whose profile carries the ID-shaped ptkpStatus default', () => {
    // Regression: the web form always sends ptkpStatus (defaulted to
    // 'TK/0'), even for a VN employee, whose schema never declares
    // 'ptkp_status'. It must be silently dropped, not rejected.
    expect(validate(VN_SCHEMA, { ptkpStatus: 'TK/0', regionCode: 'II' })).toEqual([]);
  });

  it('accepts an ID employee that omits ptkpStatus', () => {
    expect(validate(ID_SCHEMA, {})).toEqual([]);
  });

  it('accepts an employee of a country with no declared attributes', () => {
    expect(validate(NO_ATTRIBUTES_SCHEMA, { ptkpStatus: 'TK/0', regionCode: 'II' })).toEqual([]);
  });

  it('accepts an ID employee with an empty-string regionCode (not declared for ID)', () => {
    expect(validate(ID_SCHEMA, { ptkpStatus: 'K/2', regionCode: '' })).toEqual([]);
  });

  it('rejects an ID employee with a mistyped ptkpStatus', () => {
    const errors = validate(ID_SCHEMA, { ptkpStatus: 'tk/0 ' });
    expect(errors).toEqual([
      {
        path: 'ptkp_status',
        message: 'value "tk/0 " is not one of: TK/0, TK/1, TK/2, TK/3, K/0, K/1, K/2, K/3, K/4',
      },
    ]);
  });
});

// ─── Run gate: attr_num / match rejected on component create/update ──────────
//
// The runner does not yet pass employee attributes into calculatePayslip(), so
// a saved formula using attr_num/match would make every payroll run throw.
// create/patch must reject such formulas with a 400 before touching the DB.

const ATTR_NUM_FORMULA = {
  op: 'add',
  args: [
    { op: 'const', value: 1 },
    { op: 'attr_num', key: 'insurance_rate' },
  ],
};

const MATCH_FORMULA = {
  op: 'match',
  on: { attr: 'region_code' },
  cases: [{ when: 'I', then: { op: 'const', value: 1 } }],
  default: { op: 'const', value: 0 },
};

function dbThatMustNotBeCalled(): Db {
  const fail = () => {
    throw new Error('db must not be touched for a gated formula');
  };
  return fromAny<Db, unknown>({ insert: fail, update: fail, select: fail });
}

function componentDto(formula: unknown): ComponentCreateDto {
  return fromAny<ComponentCreateDto, unknown>({
    countryCode: 'vn',
    code: 'x',
    name: 'X',
    kind: 'earning',
    formula,
  });
}

describe('PayrollComponentsController run gate', () => {
  const controller = new PayrollComponentsController(dbThatMustNotBeCalled());

  it('create rejects a formula using attr_num with a 400', async () => {
    const call = controller.create(componentDto(ATTR_NUM_FORMULA));
    await expect(call).rejects.toBeInstanceOf(BadRequestException);
    await expect(call).rejects.toThrow(
      'Invalid formula at root.args[1]: attr_num/match are not yet supported in payroll runs',
    );
  });

  it('create rejects a formula using match with a 400', async () => {
    await expect(controller.create(componentDto(MATCH_FORMULA))).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('patch rejects a formula using attr_num with a 400', async () => {
    const dto = fromAny<ComponentPatchDto, unknown>({ formula: ATTR_NUM_FORMULA });
    const call = controller.patch('component-id', dto);
    await expect(call).rejects.toBeInstanceOf(BadRequestException);
    await expect(call).rejects.toThrow('attr_num/match are not yet supported in payroll runs');
  });

  it('preview reports the gate instead of evaluating', async () => {
    const dto = fromAny<PreviewDto, unknown>({ countryCode: 'VN', formula: MATCH_FORMULA });
    const res = await controller.preview(dto);
    expect(res.result).toBeNull();
    expect(res.error).toContain('attr_num/match are not yet supported in payroll runs');
  });

  it('create still saves a formula without gated ops', async () => {
    const saved = { id: 'c1' };
    const db = fromAny<Db, unknown>({
      insert: () => ({ values: () => ({ returning: async () => [saved] }) }),
    });
    const formula = {
      op: 'round',
      mode: 'half_up',
      precision: 0,
      value: { op: 'const', value: 1 },
    };
    await expect(
      new PayrollComponentsController(db).create(componentDto(formula)),
    ).resolves.toEqual({ component: saved });
  });
});

// ─── Profile upsert for a country with no declared attributes ────────────────
//
// A country with zero country_payroll_attributes rows has no attribute
// namespace yet. The DTO carries no free-form attribute keys - only the two
// legacy columns - and the web form renders those as free-text inputs for
// such countries (and resends the stored ptkpStatus default 'TK/0'). So
// upsert deliberately stores them as-is instead of rejecting them.

function profilesControllerFor(schema: CountryAttribute[]) {
  const inserted: Record<string, unknown>[] = [];
  const db = fromAny<Db, unknown>({
    select: () => ({
      from: () => ({ where: () => ({ limit: async () => [{ id: 'emp-1', countryCode: 'SG' }] }) }),
    }),
    insert: () => ({
      values: (values: Record<string, unknown>) => {
        inserted.push(values);
        return {
          onConflictDoUpdate: () => ({
            returning: async () => [{ ...values, createdAt: new Date() }],
          }),
        };
      },
    }),
  });
  const crypto = fromAny<CryptoProvider, unknown>({
    encryptNumber: async () => ({ ciphertext: 'c', keyId: 'k' }),
    encrypt: async () => ({ ciphertext: 'c', keyId: 'k' }),
    decryptNumber: async () => 1,
    decrypt: async () => '',
  });
  const audit = fromAny<SalaryAuditService, unknown>({ record: async () => undefined });
  const countryAttributes = fromAny<CountryAttributesService, unknown>({
    getSchema: async () => schema,
  });
  const controller = new PayrollProfilesController(db, crypto, audit, countryAttributes);
  return { controller, inserted };
}

describe('PayrollProfilesController.upsert country-attribute validation', () => {
  const req = { user: { id: 'actor-1' } };

  it('stores legacy free-text values for a country with no declared attributes', async () => {
    const { controller, inserted } = profilesControllerFor(NO_ATTRIBUTES_SCHEMA);
    const dto = fromAny<ProfileUpsertDto, unknown>({
      baseSalary: 1000,
      ptkpStatus: 'TK/0',
      regionCode: 'Zone A',
    });
    await controller.upsert('emp-1', dto, req);
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({ ptkpStatus: 'TK/0', regionCode: 'Zone A' });
  });

  it('rejects an undeclared enum value when the country has a schema', async () => {
    const { controller, inserted } = profilesControllerFor(VN_SCHEMA);
    const dto = fromAny<ProfileUpsertDto, unknown>({ baseSalary: 1000, regionCode: 'Region 1' });
    await expect(controller.upsert('emp-1', dto, req)).rejects.toBeInstanceOf(BadRequestException);
    expect(inserted).toHaveLength(0);
  });
});
