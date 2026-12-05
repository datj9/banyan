// Shared payroll vocabulary. Imported by the engine, calculator, seeds, admin
// UI, and tests. Keep this file pure — no NestJS, no DB imports — so it can
// be shared with frontend code if needed.

/**
 * Formula AST. Every payroll formula is one of these recursive nodes. The
 * engine evaluates them against a context. New ops require a code change AND
 * a corresponding clause in `evaluate()` AND `validateFormula()`.
 */
export type FormulaAst =
  | { op: 'const'; value: number }
  | { op: 'var'; name: string }
  | { op: 'employee_field'; name: EmployeeFieldName }
  | { op: 'constant'; key: string }
  | { op: 'add' | 'subtract' | 'multiply' | 'divide'; args: [FormulaAst, FormulaAst] }
  | { op: 'min' | 'max' | 'sum'; args: FormulaAst[] }
  | { op: 'gt' | 'gte' | 'lt' | 'lte' | 'eq'; args: [FormulaAst, FormulaAst] }
  | { op: 'if'; cond: FormulaAst; then: FormulaAst; else: FormulaAst }
  | { op: 'bracket_lookup_marginal'; value: FormulaAst; table: string }
  | { op: 'rate_lookup_flat'; value: FormulaAst; table: string }
  | { op: 'attr_num'; key: string }
  | {
      op: 'match';
      on: { attr: string };
      cases: Array<{ when: string; then: FormulaAst }>;
      default: FormulaAst; // MANDATORY — see semantics below
    }
  | { op: 'round'; value: FormulaAst; mode: RoundingMode; precision: number };

export type RoundingMode = 'half_up' | 'half_even' | 'floor' | 'ceil';
export const ROUNDING_MODES: readonly RoundingMode[] = [
  'half_up',
  'half_even',
  'floor',
  'ceil',
] as const;
export const ROUND_PRECISION_MIN = -6;
export const ROUND_PRECISION_MAX = 6;

/**
 * Engine version, NOT an AST shape version. Ops are append-only and an op's
 * semantics never change once merged, so a snapshot written under v1 evaluates
 * identically under any later engine. Bump only when the evaluator itself
 * changes in a way a reader needs to know about.
 *
 * Not yet written by any path: payroll.runner.ts does not stamp
 * payslip_lines.formula_version with this value. Until a follow-up MR wires
 * it through, every persisted line reads back the column default of 1.
 */
export const CURRENT_AST_VERSION = 2;

export type EmployeeFieldName =
  | 'base_salary'
  | 'dependents'
  | 'ptkp_status' // returns 0; engine reads as numeric, real string is on the profile
  | 'region_code' // returns 0; same caveat
  | 'country_code' // returns 0; same caveat
  | 'ptkp_table_index' // derived numeric (0/1/2) — populated by deriveEmployeeIndices
  | 'region_index'; // derived numeric (0..N) — populated by deriveEmployeeIndices

export interface BracketRow {
  threshold: number;
  rate: number;
}

export interface BracketTable {
  code: string; // 'vn_pit_2024', 'id_ter_a_2024'
  countryCode: string;
  kind: 'marginal' | 'flat';
  effectiveFrom: string; // ISO date
  rows: BracketRow[]; // sorted asc by threshold
}

export type PayrollComponentKind = 'earning' | 'deduction' | 'employer_cost' | 'computed';

export interface PayrollComponent {
  id: string;
  countryCode: string;
  code: string; // unique within country, e.g. 'bpjs_health_emp'
  name: string;
  kind: PayrollComponentKind;
  formula: FormulaAst;
  displayOrder: number;
  active: boolean;
}

export interface PayrollEmployeeContext {
  baseSalary: number;
  dependents: number;
  ptkpStatus: string; // 'TK/0', 'K/0', etc. (ID); '' (VN)
  regionCode: string; // 'I'..'IV' (VN); '' (ID)
  ptkpTableIndex: number; // derived from ptkp_map_* constants
  regionIndex: number; // derived from region_map_* constants
}

export interface PayrollContext {
  countryCode: string;
  employee: PayrollEmployeeContext;
  // Lookups injected by the calculator. Pure refs — keeps engine DB-free.
  constants: Map<string, number>;
  brackets: Map<string, BracketTable>;
  /** Enum/bool/raw attribute values, keyed by country_payroll_attributes.key. */
  attributes: Map<string, string>;
  /** Pre-parsed values for attributes declared type='number'. */
  numericAttributes: Map<string, number>;
}

export interface ResolvedPayslipLine {
  componentCode: string;
  amount: number;
  formulaSnapshot: FormulaAst;
  inputsSnapshot: Record<string, number>;
}
