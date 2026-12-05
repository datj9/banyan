import { describe, it, expect } from 'vitest';
import { evaluate, marginalLookup, flatLookup } from '@/payroll/payroll.engine';
import { applyRounding } from '@/payroll/payroll.rounding';
import { deriveEmployeeIndices } from '@/payroll/payroll.context';
import { encryptSalary } from '@/payroll/encryption.helper';
import { calculatePayslip } from '@/payroll/payroll.calculator';
import type { BracketTable, FormulaAst, PayrollContext } from '@/payroll/payroll.types';

// ─── helpers ────────────────────────────────────────────────────────────────

function makeCtx(overrides: Partial<PayrollContext> = {}): PayrollContext {
  return {
    countryCode: 'XX',
    employee: {
      baseSalary: 10_000_000,
      dependents: 1,
      ptkpStatus: 'TK/0',
      regionCode: '',
      ptkpTableIndex: 0,
      regionIndex: 0,
    },
    constants: new Map<string, number>([
      ['rate_a', 0.1],
      ['cap_a', 5_000_000],
    ]),
    attributes: new Map<string, string>(),
    numericAttributes: new Map<string, number>(),
    brackets: new Map<string, BracketTable>([
      [
        'flat_two',
        {
          code: 'flat_two',
          countryCode: 'XX',
          kind: 'flat',
          effectiveFrom: '2024-01-01',
          rows: [
            { threshold: 0, rate: 0 },
            { threshold: 1_000_000, rate: 0.05 },
            { threshold: 5_000_000, rate: 0.1 },
          ],
        },
      ],
      [
        'marg_three',
        {
          code: 'marg_three',
          countryCode: 'XX',
          kind: 'marginal',
          effectiveFrom: '2024-01-01',
          rows: [
            { threshold: 0, rate: 0.05 },
            { threshold: 5_000_000, rate: 0.1 },
            { threshold: 15_000_000, rate: 0.2 },
          ],
        },
      ],
    ]),
    ...overrides,
  };
}

function run(
  ast: FormulaAst,
  ctx: PayrollContext = makeCtx(),
  computed = new Map<string, number>(),
): number {
  return evaluate(ast, ctx, computed);
}

// ─── arithmetic & references ────────────────────────────────────────────────

describe('engine: const / var / employee_field / constant', () => {
  it('const returns its value', () => {
    expect(run({ op: 'const', value: 42 })).toBe(42);
  });

  it('var resolves from the computed map', () => {
    const computed = new Map([['gross', 1_000_000]]);
    expect(run({ op: 'var', name: 'gross' }, makeCtx(), computed)).toBe(1_000_000);
  });

  it('var throws when missing', () => {
    expect(() => run({ op: 'var', name: 'missing' })).toThrow(/var\('missing'\)/);
  });

  it('employee_field reads each defined name', () => {
    const ctx = makeCtx({
      employee: {
        baseSalary: 9_000_000,
        dependents: 2,
        ptkpStatus: 'K/2',
        regionCode: 'III',
        ptkpTableIndex: 1,
        regionIndex: 2,
      },
    });
    expect(run({ op: 'employee_field', name: 'base_salary' }, ctx)).toBe(9_000_000);
    expect(run({ op: 'employee_field', name: 'dependents' }, ctx)).toBe(2);
    expect(run({ op: 'employee_field', name: 'ptkp_table_index' }, ctx)).toBe(1);
    expect(run({ op: 'employee_field', name: 'region_index' }, ctx)).toBe(2);
    // String-typed fields are exposed as 0 — engine never reads them numerically
    expect(run({ op: 'employee_field', name: 'ptkp_status' }, ctx)).toBe(0);
    expect(run({ op: 'employee_field', name: 'region_code' }, ctx)).toBe(0);
    expect(run({ op: 'employee_field', name: 'country_code' }, ctx)).toBe(0);
  });

  it('constant resolves from the constants map', () => {
    expect(run({ op: 'constant', key: 'rate_a' })).toBeCloseTo(0.1);
  });

  it('constant throws when missing', () => {
    expect(() => run({ op: 'constant', key: 'nope' })).toThrow(/constant\('nope'\)/);
  });
});

describe('engine: arithmetic', () => {
  const c = (v: number): FormulaAst => ({ op: 'const', value: v });

  it('add / subtract / multiply on positive numbers', () => {
    expect(run({ op: 'add', args: [c(2), c(3)] })).toBe(5);
    expect(run({ op: 'subtract', args: [c(10), c(4)] })).toBe(6);
    expect(run({ op: 'multiply', args: [c(7), c(6)] })).toBe(42);
  });

  it('handles negative and zero', () => {
    expect(run({ op: 'subtract', args: [c(0), c(5)] })).toBe(-5);
    expect(run({ op: 'multiply', args: [c(-3), c(4)] })).toBe(-12);
    expect(run({ op: 'add', args: [c(-1), c(1)] })).toBe(0);
  });

  it('divide', () => {
    expect(run({ op: 'divide', args: [c(10), c(4)] })).toBe(2.5);
  });

  it('divide by zero produces Infinity (caller must wrap in if to avoid)', () => {
    expect(run({ op: 'divide', args: [c(1), c(0)] })).toBe(Infinity);
    expect(run({ op: 'divide', args: [c(-1), c(0)] })).toBe(-Infinity);
  });
});

// ─── aggregates ─────────────────────────────────────────────────────────────

describe('engine: min / max / sum', () => {
  const c = (v: number): FormulaAst => ({ op: 'const', value: v });

  it('min/max with 1, 2, many args', () => {
    expect(run({ op: 'min', args: [c(7)] })).toBe(7);
    expect(run({ op: 'max', args: [c(7)] })).toBe(7);
    expect(run({ op: 'min', args: [c(3), c(5)] })).toBe(3);
    expect(run({ op: 'max', args: [c(3), c(5)] })).toBe(5);
    expect(run({ op: 'min', args: [c(8), c(2), c(5), c(11)] })).toBe(2);
    expect(run({ op: 'max', args: [c(8), c(2), c(5), c(11)] })).toBe(11);
  });

  it('sum with 0, 1, many args', () => {
    expect(run({ op: 'sum', args: [] })).toBe(0);
    expect(run({ op: 'sum', args: [c(7)] })).toBe(7);
    expect(run({ op: 'sum', args: [c(1), c(2), c(3), c(4)] })).toBe(10);
  });

  it('min throws on zero args', () => {
    expect(() => run({ op: 'min', args: [] })).toThrow(/min\(\) requires at least 1 arg/);
  });

  it('max throws on zero args', () => {
    expect(() => run({ op: 'max', args: [] })).toThrow(/max\(\) requires at least 1 arg/);
  });
});

// ─── comparisons & if ───────────────────────────────────────────────────────

describe('engine: comparisons', () => {
  const c = (v: number): FormulaAst => ({ op: 'const', value: v });

  it('gt / gte', () => {
    expect(run({ op: 'gt', args: [c(5), c(3)] })).toBe(1);
    expect(run({ op: 'gt', args: [c(3), c(5)] })).toBe(0);
    expect(run({ op: 'gt', args: [c(5), c(5)] })).toBe(0);
    expect(run({ op: 'gte', args: [c(5), c(5)] })).toBe(1);
  });

  it('lt / lte', () => {
    expect(run({ op: 'lt', args: [c(3), c(5)] })).toBe(1);
    expect(run({ op: 'lt', args: [c(5), c(5)] })).toBe(0);
    expect(run({ op: 'lte', args: [c(5), c(5)] })).toBe(1);
  });

  it('eq', () => {
    expect(run({ op: 'eq', args: [c(7), c(7)] })).toBe(1);
    expect(run({ op: 'eq', args: [c(7), c(8)] })).toBe(0);
  });
});

describe('engine: if', () => {
  const c = (v: number): FormulaAst => ({ op: 'const', value: v });

  it('returns then-branch when cond is non-zero', () => {
    expect(run({ op: 'if', cond: c(1), then: c(100), else: c(200) })).toBe(100);
    expect(run({ op: 'if', cond: c(-5), then: c(100), else: c(200) })).toBe(100);
  });

  it('returns else-branch when cond is zero', () => {
    expect(run({ op: 'if', cond: c(0), then: c(100), else: c(200) })).toBe(200);
  });

  it('nested if (PTKP-style: pick one of three tables)', () => {
    const pick = (): FormulaAst => ({
      op: 'if',
      cond: { op: 'eq', args: [{ op: 'employee_field', name: 'ptkp_table_index' }, c(0)] },
      then: c(100),
      else: {
        op: 'if',
        cond: { op: 'eq', args: [{ op: 'employee_field', name: 'ptkp_table_index' }, c(1)] },
        then: c(200),
        else: c(300),
      },
    });
    const ctxA = makeCtx({ employee: { ...makeCtx().employee, ptkpTableIndex: 0 } });
    const ctxB = makeCtx({ employee: { ...makeCtx().employee, ptkpTableIndex: 1 } });
    const ctxC = makeCtx({ employee: { ...makeCtx().employee, ptkpTableIndex: 2 } });
    expect(run(pick(), ctxA)).toBe(100);
    expect(run(pick(), ctxB)).toBe(200);
    expect(run(pick(), ctxC)).toBe(300);
  });
});

// ─── bracket lookups ────────────────────────────────────────────────────────

describe('engine: bracket_lookup_marginal', () => {
  const ctx = makeCtx();

  it('value at or below 0 → 0', () => {
    const formula: FormulaAst = {
      op: 'bracket_lookup_marginal',
      value: { op: 'const', value: 0 },
      table: 'marg_three',
    };
    expect(run(formula, ctx)).toBe(0);
    expect(run({ ...formula, value: { op: 'const', value: -100 } }, ctx)).toBe(0);
  });

  it('value within first bracket only', () => {
    // marg_three: [0:5%, 5M:10%, 15M:20%]
    // value 3M → 3M × 5% = 150_000
    const f: FormulaAst = {
      op: 'bracket_lookup_marginal',
      value: { op: 'const', value: 3_000_000 },
      table: 'marg_three',
    };
    expect(run(f, ctx)).toBe(150_000);
  });

  it('value spanning first two brackets', () => {
    // 8M → 5M × 5% + 3M × 10% = 250_000 + 300_000 = 550_000
    const f: FormulaAst = {
      op: 'bracket_lookup_marginal',
      value: { op: 'const', value: 8_000_000 },
      table: 'marg_three',
    };
    expect(run(f, ctx)).toBe(550_000);
  });

  it('value spanning all three brackets', () => {
    // 25M → 5M × 5% + 10M × 10% + 10M × 20% = 250k + 1M + 2M = 3_250_000
    const f: FormulaAst = {
      op: 'bracket_lookup_marginal',
      value: { op: 'const', value: 25_000_000 },
      table: 'marg_three',
    };
    expect(run(f, ctx)).toBe(3_250_000);
  });

  it('value exactly on a threshold uses the bracket below', () => {
    // 5M → 5M × 5% = 250_000 (the 10% bracket starts strictly above 5M)
    const f: FormulaAst = {
      op: 'bracket_lookup_marginal',
      value: { op: 'const', value: 5_000_000 },
      table: 'marg_three',
    };
    expect(run(f, ctx)).toBe(250_000);
  });

  it('throws on missing table', () => {
    const f: FormulaAst = {
      op: 'bracket_lookup_marginal',
      value: { op: 'const', value: 1 },
      table: 'nope',
    };
    expect(() => run(f, ctx)).toThrow(/bracket table 'nope' not loaded/);
  });

  it('throws on empty rows', () => {
    const empty = makeCtx({
      brackets: new Map([
        [
          'empty',
          {
            code: 'empty',
            countryCode: 'XX',
            kind: 'marginal',
            effectiveFrom: '2024-01-01',
            rows: [],
          },
        ],
      ]),
    });
    const f: FormulaAst = {
      op: 'bracket_lookup_marginal',
      value: { op: 'const', value: 1 },
      table: 'empty',
    };
    expect(() => run(f, empty)).toThrow(/empty rows/);
  });
});

describe('engine: rate_lookup_flat', () => {
  const ctx = makeCtx();

  it('value below first threshold returns 0', () => {
    // flat_two: [0:0%, 1M:5%, 5M:10%]
    // value 500k → row at 0 (rate 0) × 500k = 0
    const f: FormulaAst = {
      op: 'rate_lookup_flat',
      value: { op: 'const', value: 500_000 },
      table: 'flat_two',
    };
    expect(run(f, ctx)).toBe(0);
  });

  it('value picks the highest threshold ≤ value', () => {
    // 2M → 5% × 2M = 100_000
    expect(
      run(
        { op: 'rate_lookup_flat', value: { op: 'const', value: 2_000_000 }, table: 'flat_two' },
        ctx,
      ),
    ).toBe(100_000);
    // 5M → 10% × 5M = 500_000
    expect(
      run(
        { op: 'rate_lookup_flat', value: { op: 'const', value: 5_000_000 }, table: 'flat_two' },
        ctx,
      ),
    ).toBe(500_000);
    // 10M (above last) → 10% × 10M = 1_000_000
    expect(
      run(
        { op: 'rate_lookup_flat', value: { op: 'const', value: 10_000_000 }, table: 'flat_two' },
        ctx,
      ),
    ).toBe(1_000_000);
  });

  it('exact threshold match uses that row', () => {
    expect(
      run(
        { op: 'rate_lookup_flat', value: { op: 'const', value: 1_000_000 }, table: 'flat_two' },
        ctx,
      ),
    ).toBe(50_000);
  });
});

// ─── composed formulas ──────────────────────────────────────────────────────

describe('engine: composed', () => {
  it('min(var(gross), const(cap)) * const(rate) — BPJS-shaped', () => {
    const formula: FormulaAst = {
      op: 'multiply',
      args: [
        {
          op: 'min',
          args: [
            { op: 'var', name: 'gross' },
            { op: 'constant', key: 'cap_a' },
          ],
        },
        { op: 'constant', key: 'rate_a' },
      ],
    };
    const computed = new Map([['gross', 8_000_000]]);
    // min(8M, 5M) * 0.1 = 500_000
    expect(evaluate(formula, makeCtx(), computed)).toBe(500_000);
  });

  it('survives a JSON round-trip and produces the same result', () => {
    const formula: FormulaAst = {
      op: 'sum',
      args: [
        {
          op: 'multiply',
          args: [
            { op: 'const', value: 100 },
            { op: 'const', value: 0.1 },
          ],
        },
        {
          op: 'subtract',
          args: [
            { op: 'const', value: 50 },
            { op: 'const', value: 5 },
          ],
        },
      ],
    };
    const direct = run(formula);
    const roundTripped = run(JSON.parse(JSON.stringify(formula)));
    expect(direct).toBe(roundTripped);
    expect(direct).toBe(10 + 45);
  });

  it('formula referencing a non-existent constant throws with the key name', () => {
    const f: FormulaAst = { op: 'constant', key: 'missing_key' };
    const ctx = makeCtx({ countryCode: 'ID' });
    expect(() => run(f, ctx)).toThrow(/missing_key.*ID/);
  });
});

// ─── pure helpers ───────────────────────────────────────────────────────────

describe('marginalLookup pure function', () => {
  const t: BracketTable = {
    code: 'vn_pit_2024',
    countryCode: 'VN',
    kind: 'marginal',
    effectiveFrom: '2024-01-01',
    rows: [
      { threshold: 0, rate: 0.05 },
      { threshold: 5_000_000, rate: 0.1 },
      { threshold: 10_000_000, rate: 0.15 },
      { threshold: 18_000_000, rate: 0.2 },
      { threshold: 32_000_000, rate: 0.25 },
      { threshold: 52_000_000, rate: 0.3 },
      { threshold: 80_000_000, rate: 0.35 },
    ],
  };

  it('VN PIT: 16,400,000 → 1,710,000', () => {
    // 5M × 5% + 5M × 10% + 6.4M × 15% = 250k + 500k + 960k = 1_710_000
    expect(marginalLookup(16_400_000, t)).toBe(1_710_000);
  });

  it('VN PIT: 5,000,000 (exact threshold) → 250,000', () => {
    expect(marginalLookup(5_000_000, t)).toBe(250_000);
  });
});

describe('flatLookup pure function', () => {
  const t: BracketTable = {
    code: 'tiny_flat',
    countryCode: 'XX',
    kind: 'flat',
    effectiveFrom: '2024-01-01',
    rows: [
      { threshold: 0, rate: 0 },
      { threshold: 5_400_000, rate: 0.0025 },
      { threshold: 7_500_000, rate: 0.015 },
    ],
  };

  it('value 8M → 0.015 × 8M = 120_000', () => {
    expect(flatLookup(8_000_000, t)).toBe(120_000);
  });

  it('value 4M → 0', () => {
    expect(flatLookup(4_000_000, t)).toBe(0);
  });

  it('exact threshold 5.4M → 13_500', () => {
    expect(flatLookup(5_400_000, t)).toBe(13_500);
  });
});

// ─── deriveEmployeeIndices (lives in payroll.context) ───────────────────────

describe('deriveEmployeeIndices', () => {
  it('reads ptkp_map_<status> with slash stripped, lowercased', () => {
    const constants = new Map([
      ['ptkp_map_tk0', 0],
      ['ptkp_map_k2', 1],
      ['region_map_iii', 2],
    ]);
    expect(deriveEmployeeIndices('TK/0', '', constants)).toEqual({
      ptkpTableIndex: 0,
      regionIndex: 0,
    });
    expect(deriveEmployeeIndices('K/2', 'III', constants)).toEqual({
      ptkpTableIndex: 1,
      regionIndex: 2,
    });
  });

  it('falls back to 0 when mapping constant missing', () => {
    expect(deriveEmployeeIndices('UNKNOWN', '', new Map())).toEqual({
      ptkpTableIndex: 0,
      regionIndex: 0,
    });
  });

  it('empty status/region returns 0 without consulting constants', () => {
    expect(deriveEmployeeIndices('', '', new Map([['ptkp_map_', 999]]))).toEqual({
      ptkpTableIndex: 0,
      regionIndex: 0,
    });
  });
});

// ─── attr_num ───────────────────────────────────────────────────────────────

describe('engine: attr_num', () => {
  it('resolves from numericAttributes', () => {
    const ctx = makeCtx({ numericAttributes: new Map([['band_multiplier', 1.5]]) });
    expect(run({ op: 'attr_num', key: 'band_multiplier' }, ctx)).toBe(1.5);
  });

  it('throws when the key is missing', () => {
    const ctx = makeCtx({ countryCode: 'MY' });
    expect(() => run({ op: 'attr_num', key: 'missing_attr' }, ctx)).toThrow(
      /attr_num\('missing_attr'\) not set for country MY/,
    );
  });

  it('throws when the stored value parsed to NaN rather than reading it as 0', () => {
    const ctx = makeCtx({ numericAttributes: new Map([['broken', NaN]]) });
    // NaN is a present value, not a missing one — attr_num must return it as-is
    // rather than silently substituting 0, so a caller comparing it downstream
    // (e.g. via `eq`) observes NaN, not a false success.
    expect(run({ op: 'attr_num', key: 'broken' }, ctx)).toBeNaN();
  });
});

// ─── match ──────────────────────────────────────────────────────────────────

describe('engine: match', () => {
  const formula: FormulaAst = {
    op: 'match',
    on: { attr: 'tax_class' },
    cases: [
      { when: 'A', then: { op: 'const', value: 10 } },
      { when: 'B', then: { op: 'const', value: 20 } },
    ],
    default: { op: 'const', value: 0 },
  };

  it('first-case hit', () => {
    const ctx = makeCtx({ attributes: new Map([['tax_class', 'A']]) });
    expect(run(formula, ctx)).toBe(10);
  });

  it('later-case hit', () => {
    const ctx = makeCtx({ attributes: new Map([['tax_class', 'B']]) });
    expect(run(formula, ctx)).toBe(20);
  });

  it('falls through to default when no case matches', () => {
    const ctx = makeCtx({ attributes: new Map([['tax_class', 'Z']]) });
    expect(run(formula, ctx)).toBe(0);
  });

  it('throws when the selector attribute is not set', () => {
    const ctx = makeCtx({ countryCode: 'ID', attributes: new Map() });
    expect(() => run(formula, ctx)).toThrow(
      /match on attribute 'tax_class' not set for country ID/,
    );
  });

  it('evaluates branches lazily — an unselected branch is never evaluated', () => {
    const lazyFormula: FormulaAst = {
      op: 'match',
      on: { attr: 'band' },
      cases: [
        { when: 'A', then: { op: 'const', value: 1 } },
        { when: 'B', then: { op: 'var', name: 'never_computed' } },
      ],
      default: { op: 'var', name: 'never_computed' },
    };
    const ctx = makeCtx({ attributes: new Map([['band', 'A']]) });
    // If 'B' or the default branch were eagerly evaluated, this would throw
    // "var('never_computed') not yet computed" — it must not.
    expect(run(lazyFormula, ctx)).toBe(1);
  });
});

// ─── round ──────────────────────────────────────────────────────────────────

describe('engine: round', () => {
  const c = (v: number): FormulaAst => ({ op: 'const', value: v });

  it('wires evaluate through applyRounding', () => {
    const formula: FormulaAst = { op: 'round', value: c(1234.565), mode: 'half_up', precision: 2 };
    expect(run(formula)).toBe(applyRounding(1234.565, 'half_up', 2));
    expect(run(formula)).toBe(1234.57);
  });

  it('rounds the result of a nested expression, not just a literal', () => {
    const formula: FormulaAst = {
      op: 'round',
      value: { op: 'divide', args: [c(10), c(3)] },
      mode: 'half_up',
      precision: 2,
    };
    expect(run(formula)).toBe(3.33);
  });
});

// ─── C2: round must diverge from round2, not agree with it ─────────────────
// round2 is Math.round(n * 100) / 100 (payroll.calculator.ts:43-45). It is
// half-toward-+infinity (not away-from-zero) and inherits float artefacts
// from multiplication. `round` is specified independently — see
// payroll.rounding.test.ts for the full case list; these two pin the
// specific divergences called out in the plan (§2.3) at the engine boundary.
describe('engine: round diverges from calculator round2 (C2)', () => {
  function round2(n: number): number {
    return Math.round(n * 100) / 100;
  }

  it('1.005 at precision 2: round2 loses the artefact, round does not', () => {
    expect(round2(1.005)).toBe(1);
    expect(applyRounding(1.005, 'half_up', 2)).toBe(1.01);
  });

  it('-2.505 at precision 2: round2 is half-toward-+infinity, round is away-from-zero', () => {
    expect(round2(-2.505)).toBe(-2.5);
    expect(applyRounding(-2.505, 'half_up', 2)).toBe(-2.51);
  });
});

// ─── negative-result boundary ───────────────────────────────────────────────
// Money is a plain JS number end to end. encryptSalary throws on a negative
// value (encryption.helper.ts:63-66); calculatePayslip must not — a negative
// line surfaces as a per-employee error via the runner's try/catch
// (payroll.runner.ts:663-669), not a crash inside the calculator itself.
describe('negative-result boundary', () => {
  it('encryptSalary throws on a negative amount', () => {
    expect(() => encryptSalary(-1)).toThrow(/non-negative/);
  });

  it('calculatePayslip returns a negative line amount without throwing', () => {
    const result = calculatePayslip({
      countryCode: 'XX',
      components: [
        {
          id: 'c1',
          countryCode: 'XX',
          code: 'negative_deduction',
          name: 'Negative deduction',
          kind: 'deduction',
          formula: { op: 'const', value: -500 },
          displayOrder: 10,
          active: true,
        },
      ],
      brackets: [],
      constants: {},
      employee: {
        baseSalary: 1_000_000,
        dependents: 0,
        ptkpStatus: '',
        regionCode: '',
      },
    });
    expect(result.lines[0]?.amount).toBe(-500);
    // The negative amount is exactly what would blow up at the encryption
    // boundary — confirm that boundary, not the calculator, is where it fails.
    expect(() => encryptSalary(result.lines[0]!.amount)).toThrow(/non-negative/);
  });
});
