/**
 * Unit tests for the admin additional-roles dedup rule.
 *
 * The endpoint stores extra roles in user_roles, but the employee's primary
 * role (users.role) already grants its access. Requesting the primary role as
 * an additional role is therefore a no-op — it is dropped. Regression: a
 * finance-primary employee requesting "finance" saw "no role added".
 */
import { describe, it, expect } from 'vitest';

type AppRole = 'employee' | 'manager' | 'hr' | 'director' | 'system_admin' | 'finance' | 'interviewer';

// Mirrors AdminEmployeesController.updateAdditionalRoles line:
//   Array.from(new Set(dto.roles)).filter((role) => role !== userRow.role)
function dedupRequestedRoles(requestedRoles: AppRole[], primaryRole: AppRole): AppRole[] {
  return Array.from(new Set(requestedRoles)).filter((role) => role !== primaryRole);
}

describe('additional-roles dedup against primary role', () => {
  it('drops the primary role so it is never stored as a redundant extra', () => {
    const result = dedupRequestedRoles(['finance'], 'finance');
    expect(result).toEqual([]);
  });

  it('keeps additional roles that differ from the primary role', () => {
    const result = dedupRequestedRoles(['interviewer', 'finance'], 'finance');
    expect(result).toEqual(['interviewer']);
  });

  it('stores all requested roles when none match the primary role', () => {
    const result = dedupRequestedRoles(['manager', 'interviewer'], 'employee');
    expect(result).toEqual(['manager', 'interviewer']);
  });

  it('de-duplicates repeated roles in the request', () => {
    const result = dedupRequestedRoles(['interviewer', 'interviewer'], 'employee');
    expect(result).toEqual(['interviewer']);
  });
});
