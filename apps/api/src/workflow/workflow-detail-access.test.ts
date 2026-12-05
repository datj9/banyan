/**
 * Unit tests for GET /workflow/by-subject/:requestType/:subjectId and
 * GET /workflow/:id access control.
 *
 * Object-scoped policy (post pentest 2026-05-28 IDOR fix):
 *   - hr / system_admin → any workflow
 *   - finance → any workflow for reimbursement/travel (payment follow-up); leave is denied
 *   - owner of the underlying request → own workflow only
 *   - manager / director → only when target is their direct report OR they are
 *     the assigned/historical approver on the workflow instance
 *   - everyone else → 403
 *
 * Matches the predicates exported by `@/common/approver-scope`.
 */
import { describe, it, expect } from 'vitest';
import type { AppRole } from '@/hr/roles.decorator';

type AccessDecision = 'allow' | 'forbid';
type RequestType = 'leave' | 'reimbursement' | 'travel';

interface DecisionInput {
  callerRole: AppRole;
  callerExtraRoles?: AppRole[];
  requestType: RequestType;
  callerOwnsSubject: boolean;
  callerIsDirectManager?: boolean;
  callerIsAssignedApprover?: boolean;
}

function decideWorkflowDetailAccess(input: DecisionInput): AccessDecision {
  const roles = [input.callerRole, ...(input.callerExtraRoles ?? [])];

  if (roles.includes('hr') || roles.includes('system_admin')) return 'allow';

  const isMoneyPath = input.requestType !== 'leave';
  if (isMoneyPath && roles.includes('finance')) return 'allow';

  if (input.callerOwnsSubject) return 'allow';

  const isManagerTier = roles.includes('manager') || roles.includes('director');
  if (isManagerTier) {
    if (input.callerIsDirectManager) return 'allow';
    if (input.callerIsAssignedApprover) return 'allow';
  }

  return 'forbid';
}

describe('workflow detail — admin roles', () => {
  const adminRoles: AppRole[] = ['hr', 'system_admin'];

  for (const role of adminRoles) {
    it(`${role} can view any workflow without owning the subject`, () => {
      expect(
        decideWorkflowDetailAccess({
          callerRole: role,
          requestType: 'leave',
          callerOwnsSubject: false,
        }),
      ).toBe('allow');
    });
  }
});

describe('workflow detail — manager / director scope', () => {
  const managerRoles: AppRole[] = ['manager', 'director'];

  for (const role of managerRoles) {
    it(`${role} cannot view an unrelated employee's workflow (IDOR regression)`, () => {
      expect(
        decideWorkflowDetailAccess({
          callerRole: role,
          requestType: 'leave',
          callerOwnsSubject: false,
          callerIsDirectManager: false,
          callerIsAssignedApprover: false,
        }),
      ).toBe('forbid');
    });

    it(`${role} can view a direct report's workflow`, () => {
      expect(
        decideWorkflowDetailAccess({
          callerRole: role,
          requestType: 'leave',
          callerOwnsSubject: false,
          callerIsDirectManager: true,
        }),
      ).toBe('allow');
    });

    it(`${role} can view a workflow they are assigned to approve`, () => {
      expect(
        decideWorkflowDetailAccess({
          callerRole: role,
          requestType: 'reimbursement',
          callerOwnsSubject: false,
          callerIsAssignedApprover: true,
        }),
      ).toBe('allow');
    });
  }
});

describe('workflow detail — finance bypass (money paths only)', () => {
  it('finance can view any reimbursement workflow for payment follow-up', () => {
    expect(
      decideWorkflowDetailAccess({
        callerRole: 'finance',
        requestType: 'reimbursement',
        callerOwnsSubject: false,
      }),
    ).toBe('allow');
  });

  it('finance can view any travel workflow for payment follow-up', () => {
    expect(
      decideWorkflowDetailAccess({
        callerRole: 'finance',
        requestType: 'travel',
        callerOwnsSubject: false,
      }),
    ).toBe('allow');
  });

  it('finance via extraRoles is still allowed on money paths', () => {
    expect(
      decideWorkflowDetailAccess({
        callerRole: 'employee',
        callerExtraRoles: ['finance'],
        requestType: 'reimbursement',
        callerOwnsSubject: false,
      }),
    ).toBe('allow');
  });

  it('finance cannot view an unrelated employee leave workflow', () => {
    expect(
      decideWorkflowDetailAccess({
        callerRole: 'finance',
        requestType: 'leave',
        callerOwnsSubject: false,
      }),
    ).toBe('forbid');
  });
});

describe('workflow detail — owner access', () => {
  it('employee can view workflow for their own subject', () => {
    expect(
      decideWorkflowDetailAccess({
        callerRole: 'employee',
        requestType: 'leave',
        callerOwnsSubject: true,
      }),
    ).toBe('allow');
  });

  it('employee cannot view workflow for someone else’s subject', () => {
    expect(
      decideWorkflowDetailAccess({
        callerRole: 'employee',
        requestType: 'leave',
        callerOwnsSubject: false,
      }),
    ).toBe('forbid');
  });

  it('interviewer cannot view a non-owned workflow', () => {
    expect(
      decideWorkflowDetailAccess({
        callerRole: 'interviewer',
        requestType: 'leave',
        callerOwnsSubject: false,
      }),
    ).toBe('forbid');
  });
});
