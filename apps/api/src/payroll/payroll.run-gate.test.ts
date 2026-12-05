import { describe, it, expect } from 'vitest';
import { RUN_GATED_OPS, findRunGatedOp } from '@/payroll/payroll.run-gate';

const ATTR_NUM = { op: 'attr_num', key: 'insurance_rate' };
const MATCH = {
  op: 'match',
  on: { attr: 'region_code' },
  cases: [{ when: 'I', then: { op: 'const', value: 1 } }],
  default: { op: 'const', value: 0 },
};

describe('findRunGatedOp', () => {
  it('gates exactly attr_num and match', () => {
    expect([...RUN_GATED_OPS].sort()).toEqual(['attr_num', 'match']);
  });

  it('returns null for a formula with no gated op', () => {
    const formula = {
      op: 'round',
      mode: 'half_up',
      precision: 0,
      value: {
        op: 'multiply',
        args: [
          { op: 'employee_field', name: 'base_salary' },
          { op: 'const', value: 0.01 },
        ],
      },
    };
    expect(findRunGatedOp(formula)).toBeNull();
  });

  it('flags a top-level attr_num', () => {
    const err = findRunGatedOp(ATTR_NUM);
    expect(err?.path).toBe('root');
    expect(err?.message).toContain('attr_num/match are not yet supported in payroll runs');
  });

  it('flags a top-level match', () => {
    expect(findRunGatedOp(MATCH)?.path).toBe('root');
  });

  it('flags a gated op nested inside args with its path', () => {
    const formula = { op: 'add', args: [{ op: 'const', value: 1 }, ATTR_NUM] };
    expect(findRunGatedOp(formula)?.path).toBe('root.args[1]');
  });

  it('flags a gated op nested inside if/round branches', () => {
    const formula = {
      op: 'if',
      cond: { op: 'const', value: 1 },
      then: { op: 'round', mode: 'half_up', precision: 0, value: MATCH },
      else: { op: 'const', value: 0 },
    };
    expect(findRunGatedOp(formula)?.path).toBe('root.then.value');
  });
});
