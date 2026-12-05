/**
 * Unit tests for GET /leave/:id access control.
 *
 * Object-scoped policy (post pentest 2026-05-28 IDOR fix):
 *   - hr / system_admin → any leave request
 *   - owner → own request
 *   - manager / director → only direct report OR assigned workflow approver
 *   - everyone else → 403
 *
 * Mirrors the canViewRequestAsApprover predicate exported by
 * `@/common/approver-scope` (no finance bypass on leave).
 */
import { describe, it, expect } from 'vitest';
import { APPROVER_ROLES, type AppRole } from '@/hr/roles.decorator';

type AccessDecision = 'allow' | 'forbid';

interface AccessInput {
  callerRole: AppRole;
  callerExtraRoles?: AppRole[];
  callerOwnsRequest: boolean;
  callerIsDirectManager?: boolean;
  callerIsAssignedApprover?: boolean;
}

function decideLeaveDetailAccess(input: AccessInput): AccessDecision {
  const roles = [input.callerRole, ...(input.callerExtraRoles ?? [])];

  if (roles.includes('hr') || roles.includes('system_admin')) return 'allow';
  if (input.callerOwnsRequest) return 'allow';

  const isManagerTier = roles.includes('manager') || roles.includes('director');
  if (isManagerTier) {
    if (input.callerIsDirectManager) return 'allow';
    if (input.callerIsAssignedApprover) return 'allow';
  }

  return 'forbid';
}

describe('GET /leave/:id — admin bypass', () => {
  const adminRoles: AppRole[] = ['hr', 'system_admin'];

  for (const role of adminRoles) {
    it(`${role} can view any leave request without owning it`, () => {
      expect(decideLeaveDetailAccess({ callerRole: role, callerOwnsRequest: false })).toBe('allow');
    });
  }
});

describe('GET /leave/:id — manager / director scope (IDOR regression)', () => {
  const managerRoles: AppRole[] = ['manager', 'director'];

  for (const role of managerRoles) {
    it(`${role} cannot view an unrelated employee's leave request`, () => {
      expect(
        decideLeaveDetailAccess({
          callerRole: role,
          callerOwnsRequest: false,
          callerIsDirectManager: false,
          callerIsAssignedApprover: false,
        }),
      ).toBe('forbid');
    });

    it(`${role} can view a direct report's leave request`, () => {
      expect(
        decideLeaveDetailAccess({
          callerRole: role,
          callerOwnsRequest: false,
          callerIsDirectManager: true,
        }),
      ).toBe('allow');
    });

    it(`${role} can view a request assigned to them in the workflow`, () => {
      expect(
        decideLeaveDetailAccess({
          callerRole: role,
          callerOwnsRequest: false,
          callerIsAssignedApprover: true,
        }),
      ).toBe('allow');
    });
  }
});

describe('GET /leave/:id — non-approver ownership requirement', () => {
  it('employee can view their own leave request', () => {
    expect(decideLeaveDetailAccess({ callerRole: 'employee', callerOwnsRequest: true })).toBe(
      'allow',
    );
  });

  it('employee cannot view another employee’s leave request', () => {
    expect(decideLeaveDetailAccess({ callerRole: 'employee', callerOwnsRequest: false })).toBe(
      'forbid',
    );
  });

  it('finance cannot view non-owned leave requests', () => {
    // finance is intentionally excluded from leave bypass — finance owns the
    // money paths (reimbursement/travel) only.
    expect(decideLeaveDetailAccess({ callerRole: 'finance', callerOwnsRequest: false })).toBe(
      'forbid',
    );
  });

  it('finance can view their own leave request like any other employee', () => {
    expect(decideLeaveDetailAccess({ callerRole: 'finance', callerOwnsRequest: true })).toBe(
      'allow',
    );
  });
});

describe('APPROVER_ROLES contract', () => {
  it('contains exactly the four approver roles', () => {
    expect(APPROVER_ROLES.size).toBe(4);
    expect(APPROVER_ROLES.has('hr')).toBe(true);
    expect(APPROVER_ROLES.has('manager')).toBe(true);
    expect(APPROVER_ROLES.has('director')).toBe(true);
    expect(APPROVER_ROLES.has('system_admin')).toBe(true);
  });

  it('does not include employee or finance', () => {
    expect(APPROVER_ROLES.has('employee')).toBe(false);
    expect(APPROVER_ROLES.has('finance')).toBe(false);
  });
});
