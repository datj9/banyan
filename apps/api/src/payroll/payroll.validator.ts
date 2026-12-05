// Recursive formula AST validator. Returns null if valid, or { path, message } on first error.
// Mirrors the engine's switch statement so every new op needs a clause here too.

import {
  ROUNDING_MODES,
  ROUND_PRECISION_MIN,
  ROUND_PRECISION_MAX,
  type EmployeeFieldName,
  type RoundingMode,
} from '@/payroll/payroll.types';

const EMPLOYEE_FIELD_NAMES: EmployeeFieldName[] = [
  'base_salary',
  'dependents',
  'ptkp_status',
  'region_code',
  'country_code',
  'ptkp_table_index',
  'region_index',
];

export type ValidationError = { path: string; message: string };

export function validateFormula(ast: unknown, path = 'root'): ValidationError | null {
  if (ast === null || typeof ast !== 'object' || Array.isArray(ast)) {
    return { path, message: 'Formula node must be a non-null object' };
  }

  const node = ast as Record<string, unknown>;

  if (typeof node['op'] !== 'string') {
    return { path, message: 'Missing or non-string "op" field' };
  }

  const op = node['op'];

  switch (op) {
    case 'const': {
      if (typeof node['value'] !== 'number') {
        return { path: `${path}.value`, message: '"value" must be a number' };
      }
      return null;
    }

    case 'var': {
      if (typeof node['name'] !== 'string') {
        return { path: `${path}.name`, message: '"name" must be a string' };
      }
      return null;
    }

    case 'employee_field': {
      if (typeof node['name'] !== 'string') {
        return { path: `${path}.name`, message: '"name" must be a string' };
      }
      if (!EMPLOYEE_FIELD_NAMES.includes(node['name'] as EmployeeFieldName)) {
        return {
          path: `${path}.name`,
          message: `"name" must be one of: ${EMPLOYEE_FIELD_NAMES.join(', ')}`,
        };
      }
      return null;
    }

    case 'constant': {
      if (typeof node['key'] !== 'string') {
        return { path: `${path}.key`, message: '"key" must be a string' };
      }
      return null;
    }

    case 'add':
    case 'subtract':
    case 'multiply':
    case 'divide': {
      if (!Array.isArray(node['args']) || node['args'].length !== 2) {
        return { path: `${path}.args`, message: `"${op}" requires exactly 2 args` };
      }
      return (
        validateFormula(node['args'][0], `${path}.args[0]`) ??
        validateFormula(node['args'][1], `${path}.args[1]`)
      );
    }

    case 'min':
    case 'max': {
      if (!Array.isArray(node['args']) || node['args'].length < 1) {
        return { path: `${path}.args`, message: `"${op}" requires at least 1 arg` };
      }
      for (let i = 0; i < node['args'].length; i++) {
        const err = validateFormula(node['args'][i], `${path}.args[${i}]`);
        if (err) return err;
      }
      return null;
    }

    case 'sum': {
      if (!Array.isArray(node['args'])) {
        return { path: `${path}.args`, message: '"sum" requires an array of args' };
      }
      for (let i = 0; i < node['args'].length; i++) {
        const err = validateFormula(node['args'][i], `${path}.args[${i}]`);
        if (err) return err;
      }
      return null;
    }

    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte':
    case 'eq': {
      if (!Array.isArray(node['args']) || node['args'].length !== 2) {
        return { path: `${path}.args`, message: `"${op}" requires exactly 2 args` };
      }
      return (
        validateFormula(node['args'][0], `${path}.args[0]`) ??
        validateFormula(node['args'][1], `${path}.args[1]`)
      );
    }

    case 'if': {
      return (
        validateFormula(node['cond'], `${path}.cond`) ??
        validateFormula(node['then'], `${path}.then`) ??
        validateFormula(node['else'], `${path}.else`)
      );
    }

    case 'bracket_lookup_marginal':
    case 'rate_lookup_flat': {
      if (typeof node['table'] !== 'string') {
        return { path: `${path}.table`, message: '"table" must be a string' };
      }
      return validateFormula(node['value'], `${path}.value`);
    }

    case 'attr_num': {
      if (typeof node['key'] !== 'string' || node['key'].length === 0) {
        return { path: `${path}.key`, message: '"key" must be a non-empty string' };
      }
      return null;
    }

    case 'match': {
      const on = node['on'];
      if (on === null || typeof on !== 'object' || Array.isArray(on)) {
        return { path: `${path}.on`, message: '"on" must be an object { attr: string }' };
      }
      const attr = (on as Record<string, unknown>)['attr'];
      if (typeof attr !== 'string' || attr.length === 0) {
        return { path: `${path}.on.attr`, message: '"on.attr" must be a non-empty string' };
      }
      const cases = node['cases'];
      if (!Array.isArray(cases) || cases.length === 0) {
        return { path: `${path}.cases`, message: '"cases" must be a non-empty array' };
      }
      const seenWhen = new Set<string>();
      for (let i = 0; i < cases.length; i++) {
        const branch = cases[i];
        if (branch === null || typeof branch !== 'object' || Array.isArray(branch)) {
          return { path: `${path}.cases[${i}]`, message: 'case must be an object' };
        }
        const when = (branch as Record<string, unknown>)['when'];
        if (typeof when !== 'string') {
          return { path: `${path}.cases[${i}].when`, message: '"when" must be a string' };
        }
        if (seenWhen.has(when)) {
          return {
            path: `${path}.cases[${i}].when`,
            message: `duplicate "when" value: "${when}"`,
          };
        }
        seenWhen.add(when);
        const err = validateFormula(
          (branch as Record<string, unknown>)['then'],
          `${path}.cases[${i}].then`,
        );
        if (err) return err;
      }
      if (node['default'] === undefined) {
        return {
          path: `${path}.default`,
          message: '"default" is required — a match without a default has an implicit-zero path',
        };
      }
      return validateFormula(node['default'], `${path}.default`);
    }

    case 'round': {
      if (!ROUNDING_MODES.includes(node['mode'] as RoundingMode)) {
        return {
          path: `${path}.mode`,
          message: `"mode" must be one of: ${ROUNDING_MODES.join(', ')}`,
        };
      }
      const precision = node['precision'];
      if (
        typeof precision !== 'number' ||
        !Number.isInteger(precision) ||
        precision < ROUND_PRECISION_MIN ||
        precision > ROUND_PRECISION_MAX
      ) {
        return {
          path: `${path}.precision`,
          message: `"precision" must be an integer in [${ROUND_PRECISION_MIN}, ${ROUND_PRECISION_MAX}]`,
        };
      }
      return validateFormula(node['value'], `${path}.value`);
    }

    default:
      return { path, message: `Unknown op: "${op}"` };
  }
}
