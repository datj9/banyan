// Pure formula evaluator. No DB, no NestJS, no business logic — given an AST
// and a context, returns a number. Any error throws with a descriptive message
// so the caller (calculator) can attribute the failure to a specific line.

import { applyRounding } from '@/payroll/payroll.rounding';
import type {
  BracketTable,
  EmployeeFieldName,
  FormulaAst,
  PayrollContext,
} from '@/payroll/payroll.types';

export function evaluate(
  ast: FormulaAst,
  ctx: PayrollContext,
  computed: Map<string, number>,
): number {
  switch (ast.op) {
    case 'const':
      return ast.value;

    case 'var': {
      const v = computed.get(ast.name);
      if (v === undefined) {
        throw new Error(`engine: var('${ast.name}') not yet computed`);
      }
      return v;
    }

    case 'employee_field':
      return employeeField(ctx, ast.name);

    case 'constant': {
      const v = ctx.constants.get(ast.key);
      if (v === undefined) {
        throw new Error(
          `engine: constant('${ast.key}') not in scope for country ${ctx.countryCode}`,
        );
      }
      return v;
    }

    case 'add':
      return evaluate(ast.args[0], ctx, computed) + evaluate(ast.args[1], ctx, computed);
    case 'subtract':
      return evaluate(ast.args[0], ctx, computed) - evaluate(ast.args[1], ctx, computed);
    case 'multiply':
      return evaluate(ast.args[0], ctx, computed) * evaluate(ast.args[1], ctx, computed);
    case 'divide':
      return evaluate(ast.args[0], ctx, computed) / evaluate(ast.args[1], ctx, computed);

    case 'min': {
      if (ast.args.length === 0) throw new Error('engine: min() requires at least 1 arg');
      return Math.min(...ast.args.map((a) => evaluate(a, ctx, computed)));
    }
    case 'max': {
      if (ast.args.length === 0) throw new Error('engine: max() requires at least 1 arg');
      return Math.max(...ast.args.map((a) => evaluate(a, ctx, computed)));
    }
    case 'sum':
      return ast.args.reduce((acc, a) => acc + evaluate(a, ctx, computed), 0);

    case 'gt':
      return evaluate(ast.args[0], ctx, computed) > evaluate(ast.args[1], ctx, computed) ? 1 : 0;
    case 'gte':
      return evaluate(ast.args[0], ctx, computed) >= evaluate(ast.args[1], ctx, computed) ? 1 : 0;
    case 'lt':
      return evaluate(ast.args[0], ctx, computed) < evaluate(ast.args[1], ctx, computed) ? 1 : 0;
    case 'lte':
      return evaluate(ast.args[0], ctx, computed) <= evaluate(ast.args[1], ctx, computed) ? 1 : 0;
    case 'eq':
      return evaluate(ast.args[0], ctx, computed) === evaluate(ast.args[1], ctx, computed) ? 1 : 0;

    case 'if': {
      const cond = evaluate(ast.cond, ctx, computed);
      return cond !== 0 ? evaluate(ast.then, ctx, computed) : evaluate(ast.else, ctx, computed);
    }

    case 'bracket_lookup_marginal': {
      const value = evaluate(ast.value, ctx, computed);
      const table = requireTable(ctx, ast.table);
      return marginalLookup(value, table);
    }

    case 'rate_lookup_flat': {
      const value = evaluate(ast.value, ctx, computed);
      const table = requireTable(ctx, ast.table);
      return flatLookup(value, table);
    }

    case 'attr_num': {
      const numericValue = ctx.numericAttributes.get(ast.key);
      if (numericValue === undefined) {
        throw new Error(`engine: attr_num('${ast.key}') not set for country ${ctx.countryCode}`);
      }
      return numericValue;
    }

    case 'match': {
      const selector = ctx.attributes.get(ast.on.attr);
      if (selector === undefined) {
        throw new Error(
          `engine: match on attribute '${ast.on.attr}' not set for country ${ctx.countryCode}`,
        );
      }
      for (const branch of ast.cases) {
        if (branch.when === selector) return evaluate(branch.then, ctx, computed);
      }
      return evaluate(ast.default, ctx, computed);
    }

    case 'round':
      return applyRounding(evaluate(ast.value, ctx, computed), ast.mode, ast.precision);

    default: {
      // exhaustive check — TS will complain here if a new op is added without a clause
      const _exhaustive: never = ast;
      throw new Error(`engine: unknown op in AST: ${JSON.stringify(_exhaustive)}`);
    }
  }
}

function employeeField(ctx: PayrollContext, name: EmployeeFieldName): number {
  switch (name) {
    case 'base_salary':
      return ctx.employee.baseSalary;
    case 'dependents':
      return ctx.employee.dependents;
    case 'ptkp_table_index':
      return ctx.employee.ptkpTableIndex;
    case 'region_index':
      return ctx.employee.regionIndex;
    // The string-typed fields are exposed as 0 — formulas should compare via
    // *_index variants instead. Returning 0 keeps numeric arithmetic safe.
    case 'ptkp_status':
    case 'region_code':
    case 'country_code':
      return 0;
    default: {
      const _exhaustive: never = name;
      throw new Error(`engine: unknown employee_field: ${String(_exhaustive)}`);
    }
  }
}

function requireTable(ctx: PayrollContext, code: string): BracketTable {
  const t = ctx.brackets.get(code);
  if (!t) throw new Error(`engine: bracket table '${code}' not loaded`);
  if (!Array.isArray(t.rows) || t.rows.length === 0) {
    throw new Error(`engine: bracket table '${code}' has empty rows`);
  }
  return t;
}

/**
 * Marginal (cumulative) lookup. For each bracket whose threshold is below
 * `value`, contribute (segment in this bracket) × rate. Used for VN PIT and
 * ID year-end annual reconciliation.
 *
 * Convention: rows are sorted asc by threshold. The rate of row i applies to
 * income in [rows[i].threshold, rows[i+1].threshold). The final row's rate
 * applies to all income above its threshold.
 */
export function marginalLookup(value: number, table: BracketTable): number {
  if (value <= 0) return 0;
  let total = 0;
  for (let i = 0; i < table.rows.length; i++) {
    const lo = table.rows[i]!.threshold;
    if (value <= lo) break;
    const hi = i + 1 < table.rows.length ? table.rows[i + 1]!.threshold : Infinity;
    const segment = Math.min(value, hi) - lo;
    total += segment * table.rows[i]!.rate;
  }
  return total;
}

/**
 * Flat lookup. Find the highest row with threshold ≤ value, return rate × value.
 * Used for ID PPh 21 monthly TER (PMK 168/2023).
 *
 * Convention: rows are sorted asc by threshold. Below the first threshold the
 * effective rate is 0 (callers seed a row with threshold=0, rate=0 if they
 * want to be explicit).
 */
export function flatLookup(value: number, table: BracketTable): number {
  if (value < 0) return 0;
  let chosenRate = 0;
  for (const row of table.rows) {
    if (row.threshold <= value) chosenRate = row.rate;
    else break;
  }
  return chosenRate * value;
}
