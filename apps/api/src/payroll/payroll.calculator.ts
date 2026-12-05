// Pure calculator: no DB, no NestJS. Given components + context data, runs the
// engine in dependency order and returns a fully-resolved payslip.
//
// Key design principle: zero hardcoded country logic. The formula AST drives
// every computation; constants and brackets are injected by the caller.

import { evaluate } from '@/payroll/payroll.engine';
import { deriveEmployeeIndices } from '@/payroll/payroll.context';
import type {
  BracketTable,
  FormulaAst,
  PayrollComponent,
  PayrollComponentKind,
  PayrollContext,
  ResolvedPayslipLine,
} from '@/payroll/payroll.types';

export interface PayrollCalculatorInput {
  countryCode: string;
  components: PayrollComponent[]; // any order — topo-sort applied internally
  brackets: BracketTable[];
  constants: Record<string, number>;
  employee: {
    baseSalary: number;
    dependents: number;
    ptkpStatus: string; // 'TK/0', 'K/2', etc. for ID; '' for VN
    regionCode: string; // 'I'..'IV' for VN; '' for ID
    // ptkpTableIndex and regionIndex are NOT passed in — derived from constants
  };
  attributes?: Record<string, string>;
  numericAttributes?: Record<string, number>;
}

export interface ResolvedPayslip {
  lines: ResolvedPayslipLine[];
  totals: {
    grossEarnings: number;
    totalDeductions: number;
    totalEmployerCost: number;
    netPay: number;
  };
}

/** Standard 2-decimal rounding for persisted amounts. */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Recursively collect all `var(name)` references from a formula AST.
 * Only `op: 'var'` nodes create inter-component dependencies.
 */
function extractVarRefs(ast: FormulaAst): Set<string> {
  const refs = new Set<string>();
  function walk(node: FormulaAst): void {
    switch (node.op) {
      case 'var':
        refs.add(node.name);
        break;
      case 'const':
      case 'employee_field':
      case 'constant':
        break;
      case 'add':
      case 'subtract':
      case 'multiply':
      case 'divide':
      case 'gt':
      case 'gte':
      case 'lt':
      case 'lte':
      case 'eq':
        walk(node.args[0]);
        walk(node.args[1]);
        break;
      case 'min':
      case 'max':
      case 'sum':
        for (const a of node.args) walk(a);
        break;
      case 'if':
        walk(node.cond);
        walk(node.then);
        walk(node.else);
        break;
      case 'bracket_lookup_marginal':
      case 'rate_lookup_flat':
        walk(node.value);
        break;
      case 'attr_num':
        break; // leaf — reads context, not another component
      case 'match':
        for (const branch of node.cases) walk(branch.then);
        walk(node.default);
        break;
      case 'round':
        walk(node.value);
        break;
      default: {
        // Compiler-enforced: a new op that isn't walked here silently corrupts BOTH
        // the topo-sort dependency graph AND the persisted inputsSnapshot (line ~183).
        const _exhaustive: never = node;
        throw new Error(`extractVarRefs: unhandled op: ${JSON.stringify(_exhaustive)}`);
      }
    }
  }
  walk(ast);
  return refs;
}

/**
 * DFS-based topological sort. Throws `Error('cycle in payroll components: a → b → a')`
 * when a cycle is detected. Only intra-component `var()` references are tracked;
 * references to unknown codes are left for the engine to throw at eval time.
 */
function topoSort(components: PayrollComponent[]): PayrollComponent[] {
  const byCode = new Map(components.map((c) => [c.code, c]));

  // Map each component to the subset of its var() refs that are also components.
  const depMap = new Map<string, string[]>();
  for (const comp of components) {
    const refs = extractVarRefs(comp.formula);
    depMap.set(
      comp.code,
      [...refs].filter((r) => byCode.has(r)),
    );
  }

  const WHITE = 0,
    GRAY = 1,
    BLACK = 2;
  const color = new Map<string, number>(components.map((c) => [c.code, WHITE]));
  const result: string[] = [];

  function dfs(code: string, ancestors: string[]): void {
    color.set(code, GRAY);
    for (const dep of depMap.get(code) ?? []) {
      const depColor = color.get(dep) ?? WHITE;
      if (depColor === GRAY) {
        const idx = ancestors.indexOf(dep);
        const cycle = [...ancestors.slice(idx), code, dep];
        throw new Error(`cycle in payroll components: ${cycle.join(' → ')}`);
      }
      if (depColor === WHITE) {
        dfs(dep, [...ancestors, code]);
      }
    }
    color.set(code, BLACK);
    result.push(code); // post-order = topo (dep-first) order
  }

  for (const comp of components) {
    if ((color.get(comp.code) ?? WHITE) === WHITE) {
      dfs(comp.code, []);
    }
  }

  // Post-order DFS push-on-finish already yields dep-first order.
  return result.map((code) => byCode.get(code)!);
}

/**
 * Main entry point. Filter to active components, topo-sort, evaluate each in
 * order, snapshot formula + inputs, compute totals, and validate net_pay
 * consistency if a `net_pay` component is present.
 */
export function calculatePayslip(input: PayrollCalculatorInput): ResolvedPayslip {
  const active = input.components.filter((c) => c.active);
  const sorted = topoSort(active);

  const constants = new Map(Object.entries(input.constants));
  const brackets = new Map(input.brackets.map((b) => [b.code, b]));
  const indices = deriveEmployeeIndices(
    input.employee.ptkpStatus,
    input.employee.regionCode,
    constants,
  );

  const ctx: PayrollContext = {
    countryCode: input.countryCode,
    employee: {
      baseSalary: input.employee.baseSalary,
      dependents: input.employee.dependents,
      ptkpStatus: input.employee.ptkpStatus,
      regionCode: input.employee.regionCode,
      ptkpTableIndex: indices.ptkpTableIndex,
      regionIndex: indices.regionIndex,
    },
    constants,
    brackets,
    attributes: new Map(Object.entries(input.attributes ?? {})),
    numericAttributes: new Map(Object.entries(input.numericAttributes ?? {})),
  };

  const compByCode = new Map(active.map((c) => [c.code, c]));
  const computed = new Map<string, number>(); // unrounded values for chaining
  const lines: ResolvedPayslipLine[] = [];

  for (const comp of sorted) {
    // Capture the resolved var values that feed this component (for audit).
    const inputsSnapshot: Record<string, number> = {};
    for (const dep of extractVarRefs(comp.formula)) {
      const val = computed.get(dep);
      if (val !== undefined) inputsSnapshot[dep] = val;
    }

    const rawAmount = evaluate(comp.formula, ctx, computed);
    computed.set(comp.code, rawAmount); // store unrounded for downstream deps

    lines.push({
      componentCode: comp.code,
      amount: round2(rawAmount),
      formulaSnapshot: comp.formula,
      inputsSnapshot,
    });
  }

  // Re-order output lines by displayOrder (topo order ≠ display order).
  lines.sort((a, b) => {
    const da = compByCode.get(a.componentCode)?.displayOrder ?? 0;
    const db = compByCode.get(b.componentCode)?.displayOrder ?? 0;
    return da - db;
  });

  // Accumulate totals from rounded line amounts.
  let grossEarnings = 0;
  let totalDeductions = 0;
  let totalEmployerCost = 0;

  for (const line of lines) {
    const kind: PayrollComponentKind | undefined = compByCode.get(line.componentCode)?.kind;
    if (kind === 'earning') grossEarnings += line.amount;
    else if (kind === 'deduction') totalDeductions += line.amount;
    else if (kind === 'employer_cost') totalEmployerCost += line.amount;
  }

  grossEarnings = round2(grossEarnings);
  totalDeductions = round2(totalDeductions);
  totalEmployerCost = round2(totalEmployerCost);

  // Net pay: prefer the formula component with code 'net_pay' if seeded; otherwise
  // derive from gross - deductions. Throw if the seeded value disagrees by > 0.01.
  const netPayLine = lines.find((l) => l.componentCode === 'net_pay');
  const expectedNet = round2(grossEarnings - totalDeductions);
  let netPay: number;

  if (netPayLine) {
    netPay = netPayLine.amount;
    const diff = Math.abs(netPay - expectedNet);
    if (diff > 0.01) {
      throw new Error(
        `payroll consistency error: net_pay component (${netPay}) differs from ` +
          `grossEarnings(${grossEarnings}) − totalDeductions(${totalDeductions}) = ${expectedNet}; ` +
          `diff = ${diff.toFixed(4)} > 0.01`,
      );
    }
  } else {
    netPay = expectedNet;
  }

  return {
    lines,
    totals: { grossEarnings, totalDeductions, totalEmployerCost, netPay },
  };
}
