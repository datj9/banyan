import { describe, it, expect } from 'vitest';
import { validateFormula } from '@/payroll/payroll.validator';

describe('validateFormula', () => {
  it('accepts a valid const node', () => {
    expect(validateFormula({ op: 'const', value: 42 })).toBeNull();
  });

  it('accepts a valid nested add with const args', () => {
    expect(
      validateFormula({
        op: 'add',
        args: [
          { op: 'const', value: 1 },
          { op: 'const', value: 2 },
        ],
      }),
    ).toBeNull();
  });

  it('accepts a valid if node', () => {
    expect(
      validateFormula({
        op: 'if',
        cond: { op: 'const', value: 1 },
        then: { op: 'const', value: 100 },
        else: { op: 'const', value: 0 },
      }),
    ).toBeNull();
  });

  it('accepts a valid bracket_lookup_marginal node', () => {
    expect(
      validateFormula({
        op: 'bracket_lookup_marginal',
        value: { op: 'employee_field', name: 'base_salary' },
        table: 'id_ter_a_2024',
      }),
    ).toBeNull();
  });

  it('returns error when op is missing', () => {
    const err = validateFormula({ value: 42 });
    expect(err).not.toBeNull();
    expect(err?.path).toBe('root');
    expect(err?.message).toContain('op');
  });

  it('returns error for unknown op', () => {
    const err = validateFormula({ op: 'weird_unknown_op' });
    expect(err).not.toBeNull();
    expect(err?.message).toContain('Unknown op');
  });

  it('returns error when add has wrong arg count (3 args)', () => {
    const err = validateFormula({
      op: 'add',
      args: [
        { op: 'const', value: 1 },
        { op: 'const', value: 2 },
        { op: 'const', value: 3 },
      ],
    });
    expect(err).not.toBeNull();
    expect(err?.path).toContain('args');
    expect(err?.message).toContain('2');
  });

  it('returns error when min has 0 args', () => {
    const err = validateFormula({ op: 'min', args: [] });
    expect(err).not.toBeNull();
    expect(err?.message).toContain('at least 1');
  });

  it('returns error for employee_field with invalid name', () => {
    const err = validateFormula({ op: 'employee_field', name: 'not_a_valid_field' });
    expect(err).not.toBeNull();
    expect(err?.path).toContain('name');
  });

  it('returns error for invalid inner else in an if node', () => {
    const err = validateFormula({
      op: 'if',
      cond: { op: 'const', value: 1 },
      then: { op: 'const', value: 100 },
      else: { op: 'unknown_bad_op' },
    });
    expect(err).not.toBeNull();
    expect(err?.path).toContain('else');
  });

  it('accepts a valid rate_lookup_flat node', () => {
    expect(
      validateFormula({
        op: 'rate_lookup_flat',
        value: { op: 'var', name: 'gross_income' },
        table: 'vn_pit_2024',
      }),
    ).toBeNull();
  });

  it('returns error when bracket_lookup_marginal has non-string table', () => {
    const err = validateFormula({
      op: 'bracket_lookup_marginal',
      value: { op: 'const', value: 1000 },
      table: 42,
    });
    expect(err).not.toBeNull();
    expect(err?.path).toContain('table');
  });

  it('accepts a valid sum with zero args', () => {
    expect(validateFormula({ op: 'sum', args: [] })).toBeNull();
  });

  it('accepts all valid employee_field names', () => {
    const names = [
      'base_salary',
      'dependents',
      'ptkp_status',
      'region_code',
      'country_code',
      'ptkp_table_index',
      'region_index',
    ];
    for (const name of names) {
      expect(validateFormula({ op: 'employee_field', name })).toBeNull();
    }
  });

  it('returns error when the root node is not an object', () => {
    expect(validateFormula(null)).not.toBeNull();
    expect(validateFormula(42)).not.toBeNull();
    expect(validateFormula('string')).not.toBeNull();
  });

  it('accepts a valid attr_num node', () => {
    expect(validateFormula({ op: 'attr_num', key: 'ptkp_status' })).toBeNull();
  });

  it('returns error for attr_num with empty key', () => {
    const err = validateFormula({ op: 'attr_num', key: '' });
    expect(err).not.toBeNull();
    expect(err?.path).toContain('key');
  });

  it('returns error for attr_num with non-string key', () => {
    const err = validateFormula({ op: 'attr_num', key: 42 });
    expect(err).not.toBeNull();
    expect(err?.path).toContain('key');
  });

  it('accepts a valid match node with default', () => {
    expect(
      validateFormula({
        op: 'match',
        on: { attr: 'tax_class' },
        cases: [
          { when: 'A', then: { op: 'const', value: 10 } },
          { when: 'B', then: { op: 'const', value: 20 } },
        ],
        default: { op: 'const', value: 0 },
      }),
    ).toBeNull();
  });

  it('returns error when match is missing default', () => {
    const err = validateFormula({
      op: 'match',
      on: { attr: 'tax_class' },
      cases: [{ when: 'A', then: { op: 'const', value: 1 } }],
    });
    expect(err).not.toBeNull();
    expect(err?.path).toContain('default');
  });

  it('returns error when match has duplicate when values', () => {
    const err = validateFormula({
      op: 'match',
      on: { attr: 'tax_class' },
      cases: [
        { when: 'A', then: { op: 'const', value: 1 } },
        { when: 'A', then: { op: 'const', value: 2 } },
      ],
      default: { op: 'const', value: 0 },
    });
    expect(err).not.toBeNull();
    expect(err?.path).toBe('root.cases[1].when');
    expect(err?.message).toContain('duplicate');
  });

  it('returns error when match has empty cases array', () => {
    const err = validateFormula({
      op: 'match',
      on: { attr: 'tax_class' },
      cases: [],
      default: { op: 'const', value: 0 },
    });
    expect(err).not.toBeNull();
    expect(err?.path).toContain('cases');
  });

  it('returns error when a match case is not an object', () => {
    const err = validateFormula({
      op: 'match',
      on: { attr: 'tax_class' },
      cases: [42],
      default: { op: 'const', value: 0 },
    });
    expect(err).not.toBeNull();
    expect(err?.path).toContain('cases[0]');
  });

  it('returns error when a match case "when" is not a string', () => {
    const err = validateFormula({
      op: 'match',
      on: { attr: 'tax_class' },
      cases: [{ when: 1, then: { op: 'const', value: 1 } }],
      default: { op: 'const', value: 0 },
    });
    expect(err).not.toBeNull();
    expect(err?.path).toContain('when');
  });

  it('returns error when match "on" is missing', () => {
    const err = validateFormula({
      op: 'match',
      cases: [{ when: 'A', then: { op: 'const', value: 1 } }],
      default: { op: 'const', value: 0 },
    });
    expect(err).not.toBeNull();
    expect(err?.path).toContain('on');
  });

  it('returns error when match "on.attr" is empty', () => {
    const err = validateFormula({
      op: 'match',
      on: { attr: '' },
      cases: [{ when: 'A', then: { op: 'const', value: 1 } }],
      default: { op: 'const', value: 0 },
    });
    expect(err).not.toBeNull();
    expect(err?.path).toContain('on.attr');
  });

  it('returns error when a nested case "then" is invalid', () => {
    const err = validateFormula({
      op: 'match',
      on: { attr: 'tax_class' },
      cases: [{ when: 'A', then: { op: 'bad_op' } }],
      default: { op: 'const', value: 0 },
    });
    expect(err).not.toBeNull();
    expect(err?.path).toContain('cases[0].then');
  });

  it('returns error when the "default" branch is invalid', () => {
    const err = validateFormula({
      op: 'match',
      on: { attr: 'tax_class' },
      cases: [{ when: 'A', then: { op: 'const', value: 1 } }],
      default: { op: 'bad_op' },
    });
    expect(err).not.toBeNull();
    expect(err?.path).toContain('default');
  });

  it('accepts a valid round node', () => {
    expect(
      validateFormula({
        op: 'round',
        value: { op: 'const', value: 1234.565 },
        mode: 'half_up',
        precision: 2,
      }),
    ).toBeNull();
  });

  it('returns error for round with unknown mode', () => {
    const err = validateFormula({
      op: 'round',
      value: { op: 'const', value: 1 },
      mode: 'nearest',
      precision: 2,
    });
    expect(err).not.toBeNull();
    expect(err?.path).toContain('mode');
  });

  it('returns error for round with precision above the max', () => {
    const err = validateFormula({
      op: 'round',
      value: { op: 'const', value: 1 },
      mode: 'half_up',
      precision: 7,
    });
    expect(err).not.toBeNull();
    expect(err?.path).toContain('precision');
  });

  it('returns error for round with a non-integer precision', () => {
    const err = validateFormula({
      op: 'round',
      value: { op: 'const', value: 1 },
      mode: 'half_up',
      precision: 1.5,
    });
    expect(err).not.toBeNull();
    expect(err?.path).toContain('precision');
  });

  it('returns error for round with a non-numeric precision', () => {
    const err = validateFormula({
      op: 'round',
      value: { op: 'const', value: 1 },
      mode: 'half_up',
      precision: 'two',
    });
    expect(err).not.toBeNull();
    expect(err?.path).toContain('precision');
  });

  it('returns error when round has an invalid nested value', () => {
    const err = validateFormula({
      op: 'round',
      value: { op: 'bad_op' },
      mode: 'half_up',
      precision: 2,
    });
    expect(err).not.toBeNull();
    expect(err?.path).toContain('value');
  });
});
