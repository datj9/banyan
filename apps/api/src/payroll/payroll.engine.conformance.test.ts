// T8 — Frozen AST conformance fixture. Every op's semantics, pinned.
//
// __fixtures__/ast-conformance.json is APPEND-ONLY: it is what turns "old
// formula_snapshot rows still mean what they meant" from a promise into a
// mechanically enforced claim. Editing an existing entry is a semantics
// change to a shipped op — forbidden. New behaviour gets a new op, and the
// new op gets a new entry appended to the fixture.
//
// This file evaluates each fixture entry through the *current* engine and
// asserts the frozen `expected` value. It intentionally does not re-test
// var()-inside-match/round topo-sort ordering or inputsSnapshot contents —
// payroll.calculator.walker.test.ts (T5) already covers that adversarial
// case at the calculator level, on both the non-first `cases[]` branch and
// `default`. This file stays at the engine level: given an AST and a
// context, does `evaluate()` return the number it has always returned.
//
// T9 (snapshot-compat) is appended at the bottom of this file: it proves a
// v1-only formula_snapshot (the seeded `pph21_monthly` AST, built from only
// `if`/`eq`/`employee_field`/`rate_lookup_flat` — ops that predate this MR)
// still evaluates identically under the engine extended with attr_num/
// match/round, and that the AST round-trips unchanged through the jsonb
// shape it is persisted in.

import { createHash } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { evaluate } from '@/payroll/payroll.engine';
import { deriveEmployeeIndices } from '@/payroll/payroll.context';
import { ID_BRACKETS, ID_COMPONENTS, ID_CONSTANTS } from '@/payroll/seed/payroll.id';
import type { BracketTable, FormulaAst, PayrollContext } from '@/payroll/payroll.types';
import conformanceFixture from '@/payroll/__fixtures__/ast-conformance.json';

// ─── Fixture shape ──────────────────────────────────────────────────────────
// Kept intentionally loose (Record<string, unknown> rather than a typed
// mirror of PayrollContext) so appending a new entry never requires editing
// this file — only the JSON. `buildContext` below is what actually enforces
// the shape at read time.

interface ConformanceEntry {
  name: string;
  ast: FormulaAst;
  context: {
    employee?: Partial<PayrollContext['employee']>;
    constants?: Record<string, number>;
    brackets?: Record<string, BracketTable>;
    attributes?: Record<string, string>;
    numericAttributes?: Record<string, number>;
    computed?: Record<string, number>;
  };
  expected: number | 'Infinity';
}

const fixture = conformanceFixture as { entries: ConformanceEntry[] };

function buildContext(partial: ConformanceEntry['context']): PayrollContext {
  return {
    countryCode: 'XX',
    employee: {
      baseSalary: 0,
      dependents: 0,
      ptkpStatus: '',
      regionCode: '',
      ptkpTableIndex: 0,
      regionIndex: 0,
      ...partial.employee,
    },
    constants: new Map(Object.entries(partial.constants ?? {})),
    brackets: new Map(Object.entries(partial.brackets ?? {})),
    attributes: new Map(Object.entries(partial.attributes ?? {})),
    numericAttributes: new Map(Object.entries(partial.numericAttributes ?? {})),
  };
}

/** JSON has no Infinity literal — the fixture spells it as the string "Infinity". */
function resolveExpected(expected: ConformanceEntry['expected']): number {
  return expected === 'Infinity' ? Number.POSITIVE_INFINITY : expected;
}

/**
 * N3 — the header comment above claims the fixture is append-only, but
 * nothing enforced it: editing an existing entry's `expected` value passed
 * silently. This hashes each entry's `{ast, context, expected}` with SHA-256
 * and pins the set of hashes for the 40 entries that exist today.
 *
 * Appending a new entry does not remove any pinned hash, so this test keeps
 * passing as the fixture grows. Editing OR deleting an existing entry changes
 * or removes its hash, so the pinned hash is no longer found and the test
 * fails loudly -- turning "frozen, append-only" from a comment into something
 * CI actually checks.
 */
function hashEntry(entry: ConformanceEntry): string {
  const payload = JSON.stringify({
    ast: entry.ast,
    context: entry.context,
    expected: entry.expected,
  });
  return createHash('sha256').update(payload).digest('hex');
}

const PINNED_ENTRY_HASHES = [
  'dbae14754f879add91081997ab92f5c4cc6ed555766926d67ba1eaa3af53e5ac',
  '4f9d520407df14574b12dc375f5d31c6277182502d70f04e98f775995fe96a17',
  'aba7637b94b4ea5e622994e4817d08dde844b444bb81d96ff0b473cea7ef9574',
  'a56c5687ac7aa2c7ff7eeac5d01da7e60d273b0d729c3514b3ab8274a2844af7',
  'a9b8d4fa3c1038d885c0b0ab6dac2de06a2dd944cfb85053d801579f17e83a1a',
  '1b61b1d65dcc94b9ae5d79f3ce6fad6c59ee666a3666fa19b3ead7a8e115a730',
  'c851edf0f166499f47c45f2f36c3a8b4a13c8ea0ba69b82a800e54f2b775a594',
  '8edb3a44d526d5ec4fcd9221f75e3e8996581b638e4a81a5d8a02e9b36bab665',
  '81b7fafa4e7fc2f042683e2a8214056eca291c4cefb663094bd88da252469cc9',
  'dd6a2cc543ceee46afce89ba6db71c780dcf06e2bd5363dd2835c4517309fd1c',
  '5d2e60c3fb45f7e7c416828241f5167db695a010002933a63a5248628eed5ce7',
  '05caf8377f08f6e4a32943927835c64c769d3a20966d06fe5b1a9ac4e172e7bb',
  '0f732fec861dc302334e58e4fd39f56246248743e6c7c792b86e11389d13771c',
  'fc00d05178f7adaef534a9b77fe3750375eec9b6f345d2b7c0185b0f61c60c48',
  '4e917fd40c1101e069582d03ead2d3d77f59393ecffd523834f5f253ca5fccca',
  'eeaac4d83a0c8f922d3734bcb303da9476b26b6ce8e56e9bf505b2daa75e7371',
  'b34a9566a5e7bb4cb7de802aaab380b339ce84d708d6a97b3d9688abcd4f3d71',
  '625d2d0f9fd36f5149efacd4184d90852db97396b81404f2f5697d80a41740da',
  '891a692b05cc5b067ecb1add8f520fcf1ef502e599155065d67ad15fc68d64be',
  'da35fd177e95a9630d324f1e965d94a2212a7561380fb8e224d661b6f6d2b9b0',
  'c995a040042fce5c6c57c23250b20db6b3194b8f70325a2755c99409a5cfc417',
  '66ad08ffa113d11abb67bc82b5f2584951dcc7de1da19c77ae41704458fa9ae0',
  '9f5b7f6b7fb86c9af7868c73a2b9a855fb74d9ad58858421ef6b0af94b933d02',
  '37e69f1fd287ad372f596b3239bb79fe5ccce8679a4b332d67f74497fbe36cc1',
  '0718ee03e31f826e2642a58d4d1781782a1e7d9c0be0c8447a9e443cbe97939b',
  '3856ddd66ba1a1ba513c9e3681d56d4758cb458c3134b26f71893ba401811212',
  '6ff9be2fd9aa7fd081406184229b186cfc366123ae464d9e1cb5e505d2e8f833',
  '577eacc09865dc2811fa8e8e3747944f3bd00d2c0f98f7f41f8c185af4309580',
  '18438f184d797555b0dc4b3098b9e2a9a0b31d6988634edbbd3c97a88bc381c8',
  '5444f0fe763a592837ae2788884dc873d3751402dfa8131ea91840cf9116f612',
  'f35e7f1ac0b37fcb02726c9b9318cfd3c5ac9b604240490e0525bca6c9b58948',
  '0699f1a20371d52801d6d1418b1c9b309cee00d909d25af9767438de9a51da43',
  '8b0ff437c55d1e78fb2839eecb36697d0849e98b770629bcf4842d08e62cf03e',
  'efb96769c53cfb27ddd7be365b65d91716c23837b367448325df3a57a4d56c16',
  '575999a9906196453fe23eb7c424136716076acf4d66f12e41a777e039891039',
  '09bf44e7a33429fc05e72842fe63896f1af34367a8d30974ed7343b23bdad0bb',
  'd534007b9399cb033e07083ff2d2573f6af00993e7f269ebc01cd5fa476c566a',
  'e59ff4613cb17f82248ee33665f1bedfcd87d532b606aef712eff31f2441a820',
  '04620ce53cc4e3ce3441bdb2e361e7e2ce90f7b76fbcc5e0baed9d7a299f8d74',
  '0972f8f51608a8d4d379794d6ee653e61f00e4158bb656073d36364335b39141',
];

describe('payroll.engine conformance fixture (frozen, append-only)', () => {
  it('every pinned entry hash from the current 40-entry fixture is still present', () => {
    const currentHashes = new Set(fixture.entries.map(hashEntry));
    for (const pinnedHash of PINNED_ENTRY_HASHES) {
      expect(currentHashes.has(pinnedHash)).toBe(true);
    }
  });

  it('the fixture is non-empty and covers every op currently in FormulaAst', () => {
    const opsInFixture = new Set(fixture.entries.map((entry) => entry.ast.op));
    const expectedOps: FormulaAst['op'][] = [
      'const',
      'var',
      'employee_field',
      'constant',
      'add',
      'subtract',
      'multiply',
      'divide',
      'min',
      'max',
      'sum',
      'gt',
      'gte',
      'lt',
      'lte',
      'eq',
      'if',
      'bracket_lookup_marginal',
      'rate_lookup_flat',
      'attr_num',
      'match',
      'round',
    ];
    for (const op of expectedOps) {
      expect(opsInFixture.has(op)).toBe(true);
    }
  });

  for (const entry of fixture.entries) {
    it(entry.name, () => {
      const ctx = buildContext(entry.context);
      const computed = new Map(Object.entries(entry.context.computed ?? {}));
      const result = evaluate(entry.ast, ctx, computed);
      expect(result).toBe(resolveExpected(entry.expected));
    });
  }
});

// ─── T9 — Snapshot-compat: a v1-only AST still evaluates identically ───────

describe('snapshot-compat: a pre-existing formula_snapshot evaluates unchanged', () => {
  const pph21Monthly = ID_COMPONENTS.find((c) => c.code === 'pph21_monthly');
  if (pph21Monthly === undefined) {
    throw new Error('seed/payroll.id.ts: pph21_monthly component not found — seed changed');
  }
  const snapshot = pph21Monthly.formula;

  it('uses only v1-era ops (predates attr_num/match/round)', () => {
    const v1Ops: Array<FormulaAst['op']> = [
      'if',
      'eq',
      'employee_field',
      'const',
      'rate_lookup_flat',
      'var',
    ];
    function walk(node: FormulaAst): void {
      expect(v1Ops).toContain(node.op);
      switch (node.op) {
        case 'if':
          walk(node.cond);
          walk(node.then);
          walk(node.else);
          break;
        case 'eq':
          walk(node.args[0]);
          walk(node.args[1]);
          break;
        case 'rate_lookup_flat':
          walk(node.value);
          break;
        case 'employee_field':
        case 'const':
        case 'var':
          break;
        default:
          throw new Error(`snapshot-compat: unexpected op '${node.op}' in pph21_monthly`);
      }
    }
    walk(snapshot);
  });

  it('evaluates to the same 1,500,000 rupiah the K/2, 25M golden asserts (seed/payroll.id.test.ts)', () => {
    const constants = new Map(Object.entries(ID_CONSTANTS));
    const ctx: PayrollContext = {
      countryCode: 'ID',
      employee: {
        baseSalary: 25_000_000,
        dependents: 0,
        ptkpStatus: 'K/2',
        regionCode: '',
        ...deriveEmployeeIndices('K/2', '', constants),
      },
      constants,
      brackets: new Map(ID_BRACKETS.map((table) => [table.code, table])),
      attributes: new Map(),
      numericAttributes: new Map(),
    };
    const computed = new Map<string, number>([['gross_salary', 25_000_000]]);

    const result = evaluate(snapshot, ctx, computed);

    expect(result).toBe(1_500_000);
  });

  it('round-trips unchanged through the jsonb shape it is persisted in', () => {
    const roundTripped = JSON.parse(JSON.stringify(snapshot)) as FormulaAst;
    expect(roundTripped).toEqual(snapshot);
  });
});
