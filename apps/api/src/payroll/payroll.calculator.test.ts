import { describe, it, expect } from 'vitest';
import { calculatePayslip } from '@/payroll/payroll.calculator';
import type { FormulaAst, PayrollComponent } from '@/payroll/payroll.types';
import { ID_BRACKETS, ID_COMPONENTS, ID_CONSTANTS } from '@/payroll/seed/payroll.id';
import { VN_BRACKETS, VN_COMPONENTS, VN_CONSTANTS } from '@/payroll/seed/payroll.vn';

// ─── helpers ─────────────────────────────────────────────────────────────────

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

// ─── topological sort ────────────────────────────────────────────────────────

describe('calculatePayslip: topological sort', () => {
  it('evaluates deps before dependents regardless of input order', () => {
    // Input order: A, B, C — but C has no deps, B needs C, A needs B.
    const comps: PayrollComponent[] = [
      mkComp('A', 'earning', varRef('B'), 30),
      mkComp('B', 'computed', varRef('C'), 20),
      mkComp('C', 'earning', c(100), 10),
    ];
    const result = calculatePayslip({
      countryCode: 'XX',
      components: comps,
      brackets: [],
      constants: {},
      employee: noEmployee(),
    });
    const m = new Map(result.lines.map((l) => [l.componentCode, l.amount]));
    expect(m.get('C')).toBe(100);
    expect(m.get('B')).toBe(100);
    expect(m.get('A')).toBe(100);
  });

  it('handles a three-level chain given in reverse order', () => {
    const comps: PayrollComponent[] = [
      mkComp('net', 'computed', { op: 'subtract', args: [varRef('gross'), varRef('tax')] }, 900),
      mkComp('tax', 'deduction', { op: 'multiply', args: [varRef('gross'), c(0.1)] }, 200),
      mkComp('gross', 'earning', c(10_000_000), 10),
    ];
    const result = calculatePayslip({
      countryCode: 'XX',
      components: comps,
      brackets: [],
      constants: {},
      employee: noEmployee(),
    });
    const m = new Map(result.lines.map((l) => [l.componentCode, l.amount]));
    expect(m.get('gross')).toBe(10_000_000);
    expect(m.get('tax')).toBe(1_000_000);
    expect(m.get('net')).toBe(9_000_000);
  });
});

// ─── cycle detection ─────────────────────────────────────────────────────────

describe('calculatePayslip: cycle detection', () => {
  it('throws with both component names for A → B → A', () => {
    const comps: PayrollComponent[] = [
      mkComp('A', 'earning', varRef('B')),
      mkComp('B', 'earning', varRef('A')),
    ];
    expect(() =>
      calculatePayslip({
        countryCode: 'XX',
        components: comps,
        brackets: [],
        constants: {},
        employee: noEmployee(),
      }),
    ).toThrow(/cycle.*A.*B|cycle.*B.*A/i);
  });

  it('throws for a three-node cycle A → B → C → A', () => {
    const comps: PayrollComponent[] = [
      mkComp('A', 'earning', varRef('C')),
      mkComp('B', 'earning', varRef('A')),
      mkComp('C', 'earning', varRef('B')),
    ];
    expect(() =>
      calculatePayslip({
        countryCode: 'XX',
        components: comps,
        brackets: [],
        constants: {},
        employee: noEmployee(),
      }),
    ).toThrow(/cycle/i);
  });
});

// ─── disabled components ─────────────────────────────────────────────────────

describe('calculatePayslip: disabled components', () => {
  it('skips inactive components', () => {
    const comps: PayrollComponent[] = [
      mkComp('active_earn', 'earning', c(5_000_000), 10, true),
      mkComp('inactive_ded', 'deduction', c(500_000), 20, false),
    ];
    const result = calculatePayslip({
      countryCode: 'XX',
      components: comps,
      brackets: [],
      constants: {},
      employee: noEmployee(),
    });
    expect(result.lines.map((l) => l.componentCode)).toEqual(['active_earn']);
    expect(result.totals.totalDeductions).toBe(0);
    expect(result.totals.grossEarnings).toBe(5_000_000);
  });
});

// ─── totals ──────────────────────────────────────────────────────────────────

describe('calculatePayslip: totals', () => {
  it('aggregates earnings, deductions, and employer_cost separately', () => {
    const comps: PayrollComponent[] = [
      mkComp('e1', 'earning', c(5_000_000), 10),
      mkComp('e2', 'earning', c(3_000_000), 20),
      mkComp('d1', 'deduction', c(500_000), 30),
      mkComp('d2', 'deduction', c(200_000), 40),
      mkComp('er', 'employer_cost', c(400_000), 50),
    ];
    const result = calculatePayslip({
      countryCode: 'XX',
      components: comps,
      brackets: [],
      constants: {},
      employee: noEmployee(),
    });
    expect(result.totals.grossEarnings).toBe(8_000_000);
    expect(result.totals.totalDeductions).toBe(700_000);
    expect(result.totals.totalEmployerCost).toBe(400_000);
    expect(result.totals.netPay).toBe(7_300_000);
  });

  it('net_pay component within tolerance does not throw', () => {
    const comps: PayrollComponent[] = [
      mkComp('gross', 'earning', c(10_000_000), 10),
      mkComp('ded', 'deduction', c(1_000_000), 20),
      mkComp(
        'net_pay',
        'computed',
        { op: 'subtract', args: [varRef('gross'), varRef('ded')] },
        900,
      ),
    ];
    const result = calculatePayslip({
      countryCode: 'XX',
      components: comps,
      brackets: [],
      constants: {},
      employee: noEmployee(),
    });
    expect(result.totals.netPay).toBe(9_000_000);
  });

  it('net_pay component differing by > 0.01 from gross - deductions throws', () => {
    const comps: PayrollComponent[] = [
      mkComp('gross', 'earning', c(10_000_000), 10),
      mkComp('ded', 'deduction', c(1_000_000), 20),
      mkComp('net_pay', 'computed', c(5_000_000), 900), // intentionally wrong
    ];
    expect(() =>
      calculatePayslip({
        countryCode: 'XX',
        components: comps,
        brackets: [],
        constants: {},
        employee: noEmployee(),
      }),
    ).toThrow(/consistency/i);
  });
});

// ─── ID Case 2 round-trip (Manager K/2, 25M IDR) ─────────────────────────────

describe('calculatePayslip: ID Case 2 — K/2, 25,000,000 IDR', () => {
  const result = calculatePayslip({
    countryCode: 'ID',
    components: ID_COMPONENTS.map((c, i) => ({ ...c, id: `id-${i}` })),
    brackets: ID_BRACKETS,
    constants: ID_CONSTANTS,
    employee: { baseSalary: 25_000_000, dependents: 0, ptkpStatus: 'K/2', regionCode: '' },
  });

  const m = new Map(result.lines.map((l) => [l.componentCode, l.amount]));

  it('gross_salary', () => expect(m.get('gross_salary')).toBe(25_000_000));
  it('bpjs_health_emp (1%, cap 12M)', () => expect(m.get('bpjs_health_emp')).toBe(120_000));
  it('bpjs_jht_emp (2%)', () => expect(m.get('bpjs_jht_emp')).toBe(500_000));
  it('bpjs_jp_emp (1%, cap 9,559,600)', () => expect(m.get('bpjs_jp_emp')).toBe(95_596));
  it('pph21_monthly (Table B, 6%)', () => expect(m.get('pph21_monthly')).toBe(1_500_000));
  it('net_pay', () => expect(m.get('net_pay')).toBe(22_784_404));

  it('totals.grossEarnings equals gross_salary', () =>
    expect(result.totals.grossEarnings).toBe(25_000_000));

  it('totals.netPay = grossEarnings - totalDeductions', () =>
    expect(result.totals.netPay).toBeCloseTo(
      result.totals.grossEarnings - result.totals.totalDeductions,
      2,
    ));
});

// ─── VN Case 2 round-trip (Manager + 2 deps, 40M VND, Region I) ──────────────

describe('calculatePayslip: VN Case 2 — Region I, 2 deps, 40,000,000 VND', () => {
  // Use only the 2024-effective bracket (the test asserts 2024 baseline
  // behavior with 2024 constants — bracket+constant eras must match).
  const brackets2024 = VN_BRACKETS.filter((b) => b.effectiveFrom === '2024-07-01');
  const result = calculatePayslip({
    countryCode: 'VN',
    components: VN_COMPONENTS.map((c, i) => ({ ...c, id: `vn-${i}` })),
    brackets: brackets2024,
    constants: VN_CONSTANTS,
    employee: { baseSalary: 40_000_000, dependents: 2, ptkpStatus: '', regionCode: 'I' },
  });

  const m = new Map(result.lines.map((l) => [l.componentCode, l.amount]));

  it('bhxh_emp (8%)', () => expect(m.get('bhxh_emp')).toBe(3_200_000));
  it('bhyt_emp (1.5%)', () => expect(m.get('bhyt_emp')).toBe(600_000));
  it('bhtn_emp (1%)', () => expect(m.get('bhtn_emp')).toBe(400_000));
  // taxable = 40M − bhxh − bhyt − bhtn − 11M − (2 × 4.4M) = 16,000,000
  it('taxable_income', () => expect(m.get('taxable_income')).toBe(16_000_000));
  // pit (7-band 2024): 5M×5% + 5M×10% + 6M×15% = 1,650,000
  it('pit_monthly (marginal)', () => expect(m.get('pit_monthly')).toBeCloseTo(1_650_000, 6));
  // net = 40M − 3.2M − 600k − 400k − 1.65M = 34,150,000
  it('net_pay', () => expect(m.get('net_pay')).toBeCloseTo(34_150_000, 6));

  it('totals.netPay ≈ grossEarnings - totalDeductions', () =>
    expect(result.totals.netPay).toBeCloseTo(
      result.totals.grossEarnings - result.totals.totalDeductions,
      2,
    ));
});
