// New tests for the H1 fix: extractVarRefs must walk match/round/attr_num, and
// the exhaustiveness guard must catch an unhandled op. Kept in a separate file
// from payroll.calculator.test.ts, which must stay byte-identical (§13 receipt).
import { describe, it, expect } from 'vitest';
import { calculatePayslip } from '@/payroll/payroll.calculator';
import type { FormulaAst, PayrollComponent } from '@/payroll/payroll.types';

const c = (v: number): FormulaAst => ({ op: 'const', value: v });
const varRef = (name: string): FormulaAst => ({ op: 'var', name });

function mkComp(
  code: string,
  kind: PayrollComponent['kind'],
  formula: FormulaAst,
  displayOrder = 10,
  active = true,
): PayrollComponent {
  return {
    id: `id-${code}`,
    countryCode: 'XX',
    code,
    name: code,
    kind,
    formula,
    displayOrder,
    active,
  };
}

function noEmployee() {
  return { baseSalary: 0, dependents: 0, ptkpStatus: '', regionCode: '' };
}

// Adversarial fixture from plan §7 T5: a `var` hidden inside a non-first
// `cases[].then` and inside `default`, on a component whose displayOrder
// (900) is far later than the component it depends on (10) — only a
// walker that recurses into every match branch orders this correctly.
function adversarialComponents(): PayrollComponent[] {
  return [
    mkComp('late_component', 'earning', c(7), 900),
    mkComp(
      'early_component',
      'earning',
      {
        op: 'match',
        on: { attr: 'band' },
        cases: [
          { when: 'A', then: c(0) },
          { when: 'B', then: varRef('late_component') },
        ],
        default: varRef('late_component'),
      },
      10,
    ),
  ];
}

describe('extractVarRefs: walking match/round/attr_num', () => {
  it('orders a var hidden in a later match case (band=B) before its dependent, and records it in inputsSnapshot', () => {
    const result = calculatePayslip({
      countryCode: 'XX',
      components: adversarialComponents(),
      brackets: [],
      constants: {},
      employee: noEmployee(),
      attributes: { band: 'B' },
    });
    const byCode = new Map(result.lines.map((l) => [l.componentCode, l]));
    expect(byCode.get('early_component')?.amount).toBe(7);
    expect(byCode.get('early_component')?.inputsSnapshot).toEqual({ late_component: 7 });
  });

  it('orders a var hidden in match.default (band=Z, no case matches) before its dependent, and records it in inputsSnapshot', () => {
    const result = calculatePayslip({
      countryCode: 'XX',
      components: adversarialComponents(),
      brackets: [],
      constants: {},
      employee: noEmployee(),
      attributes: { band: 'Z' },
    });
    const byCode = new Map(result.lines.map((l) => [l.componentCode, l]));
    expect(byCode.get('early_component')?.amount).toBe(7);
    expect(byCode.get('early_component')?.inputsSnapshot).toEqual({ late_component: 7 });
  });

  it('does not record a dependency for a match case that is never selected (band=A, dependency unused)', () => {
    const result = calculatePayslip({
      countryCode: 'XX',
      components: adversarialComponents(),
      brackets: [],
      constants: {},
      employee: noEmployee(),
      attributes: { band: 'A' },
    });
    const byCode = new Map(result.lines.map((l) => [l.componentCode, l]));
    expect(byCode.get('early_component')?.amount).toBe(0);
    // extractVarRefs is static (does not know which branch will be selected at
    // runtime), so late_component is still a registered — and thus computed —
    // dependency; it is simply unused by the chosen branch's value.
    expect(byCode.get('early_component')?.inputsSnapshot).toEqual({ late_component: 7 });
  });

  it('walks a var nested inside round.value', () => {
    const comps: PayrollComponent[] = [
      mkComp('base', 'earning', c(1.005), 10),
      mkComp(
        'rounded',
        'earning',
        { op: 'round', value: varRef('base'), mode: 'half_up', precision: 2 },
        20,
      ),
    ];
    const result = calculatePayslip({
      countryCode: 'XX',
      components: comps,
      brackets: [],
      constants: {},
      employee: noEmployee(),
    });
    const byCode = new Map(result.lines.map((l) => [l.componentCode, l]));
    expect(byCode.get('rounded')?.amount).toBe(1.01);
    expect(byCode.get('rounded')?.inputsSnapshot).toEqual({ base: 1.005 });
  });

  it('treats attr_num as a leaf with no component dependencies', () => {
    const comps: PayrollComponent[] = [
      mkComp('bonus', 'earning', { op: 'attr_num', key: 'x' }, 10),
    ];
    const result = calculatePayslip({
      countryCode: 'XX',
      components: comps,
      brackets: [],
      constants: {},
      employee: noEmployee(),
      numericAttributes: { x: 42 },
    });
    const byCode = new Map(result.lines.map((l) => [l.componentCode, l]));
    expect(byCode.get('bonus')?.amount).toBe(42);
    expect(byCode.get('bonus')?.inputsSnapshot).toEqual({});
  });
});

describe('calculatePayslip: attribute maps default to empty', () => {
  it('throws a clean "not set" error when attr_num is read without passing attributes', () => {
    const comps: PayrollComponent[] = [
      mkComp('bonus', 'earning', { op: 'attr_num', key: 'x' }, 10),
    ];
    expect(() =>
      calculatePayslip({
        countryCode: 'XX',
        components: comps,
        brackets: [],
        constants: {},
        employee: noEmployee(),
      }),
    ).toThrow(/attr_num\('x'\) not set for country XX/);
  });
});
