// Temporary gate: formula ops the engine/validator support but payroll runs
// cannot evaluate yet.
//
// attr_num and match read per-employee attributes, but PayrollRunner does not
// pass `attributes` / `numericAttributes` into calculatePayslip() yet (MR B in
// docs/adr/0001-country-extensible-payroll-attributes.md, section 8). A saved
// component using either op would make the engine throw for every employee in
// every run, so admin component create/update/preview reject them here.
//
// To lift the gate once the runner wires attributes: delete the op from
// RUN_GATED_OPS (or delete this file and its call sites in
// admin/payroll-components.controller.ts).

import type { ValidationError } from '@/payroll/payroll.validator';

export const RUN_GATED_OPS: ReadonlySet<string> = new Set(['attr_num', 'match']);

const GATE_MESSAGE =
  'attr_num/match are not yet supported in payroll runs (the runner does not pass employee attributes yet)';

/**
 * Returns the first node using a gated op, or null. Walks every nested
 * object/array generically so it stays correct as new ops are added.
 * Call only after validateFormula() has accepted the AST.
 */
export function findRunGatedOp(ast: unknown, path = 'root'): ValidationError | null {
  if (Array.isArray(ast)) {
    for (let i = 0; i < ast.length; i++) {
      const err = findRunGatedOp(ast[i], `${path}[${i}]`);
      if (err) return err;
    }
    return null;
  }
  if (ast === null || typeof ast !== 'object') return null;

  const node = ast as Record<string, unknown>;
  if (typeof node['op'] === 'string' && RUN_GATED_OPS.has(node['op'])) {
    return { path, message: GATE_MESSAGE };
  }
  for (const [key, child] of Object.entries(node)) {
    const err = findRunGatedOp(child, `${path}.${key}`);
    if (err) return err;
  }
  return null;
}
