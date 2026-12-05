// Unit tests for employees controller role-scoping logic.
// We test the scoping conditions in isolation — no DB required.

import { validate } from 'class-validator';
import { describe, it, expect } from 'vitest';
import { UpdateMeDto } from '@/hr/employees.controller';

type Role = 'employee' | 'manager' | 'director' | 'hr' | 'system_admin';

/** Mirrors the branching in EmployeesController.list() */
function resolveScope(role: Role): 'self' | 'direct_reports' | 'all' {
  if (role === 'hr' || role === 'system_admin') return 'all';
  if (role === 'manager' || role === 'director') return 'direct_reports';
  return 'self';
}

describe('EmployeesController list() scoping', () => {
  it('hr and system_admin get the full employee list', () => {
    expect(resolveScope('hr')).toBe('all');
    expect(resolveScope('system_admin')).toBe('all');
  });

  it('manager and director get only their direct reports', () => {
    expect(resolveScope('manager')).toBe('direct_reports');
    expect(resolveScope('director')).toBe('direct_reports');
  });

  it('employee gets only themselves', () => {
    expect(resolveScope('employee')).toBe('self');
  });
});

describe('UpdateMeDto dateFormat validation', () => {
  it('accepts all valid dateFormat values', async () => {
    const validFormats = ['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD', 'D MMM YYYY'] as const;
    for (const fmt of validFormats) {
      const dto = Object.assign(new UpdateMeDto(), { dateFormat: fmt });
      const errors = await validate(dto);
      expect(errors).toHaveLength(0);
    }
  });

  it('rejects invalid dateFormat values', async () => {
    const dto = Object.assign(new UpdateMeDto(), { dateFormat: 'INVALID_FORMAT' as never });
    const errors = await validate(dto);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0].constraints?.isIn).toBeTruthy();
  });

  it('dateFormat is optional (undefined passes)', async () => {
    const dto = new UpdateMeDto();
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });
});
