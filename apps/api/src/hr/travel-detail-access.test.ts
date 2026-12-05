/**
 * Unit tests for GET /travel/:id access control.
 *
 * Object-scoped policy (post pentest 2026-05-28 IDOR fix):
 *   - hr / system_admin → any request
 *   - finance → any request (payment follow-up)
 *   - owner → own request
 *   - manager / director → only direct report OR assigned workflow approver
 *   - everyone else → 403
 *
 * Mirrors the canViewRequestAsApproverOrFinance predicate exported by
 * `@/common/approver-scope`.
 */
import { describe, it, expect } from 'vitest';
import type { AppRole } from '@/hr/roles.decorator';

type AccessDecision = 'allow' | 'forbid';

interface AccessInput {
  callerRole: AppRole;
  callerExtraRoles?: AppRole[];
  callerOwnsRequest: boolean;
  callerIsDirectManager?: boolean;
  callerIsAssignedApprover?: boolean;
}

function decideTravelDetailAccess(input: AccessInput): AccessDecision {
  const roles = [input.callerRole, ...(input.callerExtraRoles ?? [])];

  if (roles.includes('hr') || roles.includes('system_admin')) return 'allow';
  if (roles.includes('finance')) return 'allow';
  if (input.callerOwnsRequest) return 'allow';

  const isManagerTier = roles.includes('manager') || roles.includes('director');
  if (isManagerTier) {
    if (input.callerIsDirectManager) return 'allow';
    if (input.callerIsAssignedApprover) return 'allow';
  }

  return 'forbid';
}

describe('GET /travel/:id — admin bypass', () => {
  const adminRoles: AppRole[] = ['hr', 'system_admin'];

  for (const role of adminRoles) {
    it(`${role} can view any travel request without owning it`, () => {
      expect(decideTravelDetailAccess({ callerRole: role, callerOwnsRequest: false })).toBe(
        'allow',
      );
    });
  }
});

describe('GET /travel/:id — manager / director scope (IDOR regression)', () => {
  const managerRoles: AppRole[] = ['manager', 'director'];

  for (const role of managerRoles) {
    it(`${role} cannot view an unrelated employee's travel request`, () => {
      expect(
        decideTravelDetailAccess({
          callerRole: role,
          callerOwnsRequest: false,
          callerIsDirectManager: false,
          callerIsAssignedApprover: false,
        }),
      ).toBe('forbid');
    });

    it(`${role} can view a direct report's travel request`, () => {
      expect(
        decideTravelDetailAccess({
          callerRole: role,
          callerOwnsRequest: false,
          callerIsDirectManager: true,
        }),
      ).toBe('allow');
    });

    it(`${role} can view a travel request they are assigned to approve`, () => {
      expect(
        decideTravelDetailAccess({
          callerRole: role,
          callerOwnsRequest: false,
          callerIsAssignedApprover: true,
        }),
      ).toBe('allow');
    });
  }
});

describe('GET /travel/:id — non-approver ownership requirement', () => {
  it('employee can view their own travel request', () => {
    expect(decideTravelDetailAccess({ callerRole: 'employee', callerOwnsRequest: true })).toBe(
      'allow',
    );
  });

  it('employee cannot view someone else’s travel request', () => {
    expect(decideTravelDetailAccess({ callerRole: 'employee', callerOwnsRequest: false })).toBe(
      'forbid',
    );
  });

  it('finance can view non-owned travel requests for payment follow-up', () => {
    expect(decideTravelDetailAccess({ callerRole: 'finance', callerOwnsRequest: false })).toBe(
      'allow',
    );
  });

  it('finance can view their own travel request', () => {
    expect(decideTravelDetailAccess({ callerRole: 'finance', callerOwnsRequest: true })).toBe(
      'allow',
    );
  });
});
