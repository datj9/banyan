/**
 * Contract tests for canViewRequestAsApprover and canViewRequestAsApproverOrFinance.
 *
 * Covers the IDOR fix from pentest 2026-05-28: manager/director may not view an
 * unrelated employee's request — only direct reports OR the workflow's assigned
 * approver (current or historical).
 *
 * The Db is mocked with the minimum surface the predicates touch:
 *   - employees lookup by id to read managerId
 *   - workflowInstances lookup by (requestType, subjectId) most-recent
 *   - workflowDecisions lookup by (instanceId, resolvedApproverUserId)
 */
import { describe, it, expect } from 'vitest';
import type { Db } from '@/db/db.module';
import { employees, workflowInstances, workflowDecisions } from '@/db/schema';
import {
  canViewRequestAsApprover,
  canViewRequestAsApproverOrFinance,
  type ApproverScopeArgs,
} from '@/common/approver-scope';

// Walk an arbitrary object graph collecting every string literal — avoids
// JSON.stringify which blows up on drizzle's circular PgTable references.
function collectStrings(
  node: unknown,
  out: Set<string> = new Set(),
  seen: Set<object> = new Set(),
): Set<string> {
  if (typeof node === 'string') {
    out.add(node);
    return out;
  }
  if (!node || typeof node !== 'object') return out;
  if (seen.has(node as object)) return out;
  seen.add(node as object);

  if (Array.isArray(node)) {
    for (const item of node) collectStrings(item, out, seen);
    return out;
  }

  for (const value of Object.values(node as Record<string, unknown>)) {
    collectStrings(value, out, seen);
  }
  return out;
}

interface MockState {
  managerByEmployee: Record<string, string | null>;
  currentApproverByInstance: Record<string, string | null>;
  historicalDecisions: Array<{ instanceId: string; userId: string }>;
  instanceForSubject: Record<string, string>;
}

function allKnownInstanceIds(state: MockState): string[] {
  const ids = new Set<string>(Object.values(state.instanceForSubject));
  for (const id of Object.keys(state.currentApproverByInstance)) ids.add(id);
  for (const decision of state.historicalDecisions) ids.add(decision.instanceId);
  return Array.from(ids);
}

function buildMockDb(state: MockState): Db {
  let pendingSelect: 'employee' | 'instance' | 'decision' | null = null;
  let pendingEmployeeId: string | null = null;
  let pendingSubjectKey: string | null = null;
  let pendingDecisionInstanceId: string | null = null;
  let pendingDecisionUserId: string | null = null;

  const chain = {
    from(table: unknown) {
      if (table === employees) pendingSelect = 'employee';
      else if (table === workflowInstances) pendingSelect = 'instance';
      else if (table === workflowDecisions) pendingSelect = 'decision';
      return chain;
    },
    where(predicateBag: unknown) {
      const strings = collectStrings(predicateBag);
      if (pendingSelect === 'employee') {
        for (const id of Object.keys(state.managerByEmployee)) {
          if (strings.has(id)) {
            pendingEmployeeId = id;
            break;
          }
        }
      } else if (pendingSelect === 'instance') {
        // Try exact instance-id lookup first (workflow `detail` route path).
        for (const instanceId of allKnownInstanceIds(state)) {
          if (strings.has(instanceId)) {
            pendingSubjectKey = `__id__::${instanceId}`;
            break;
          }
        }
        if (!pendingSubjectKey) {
          for (const key of Object.keys(state.instanceForSubject)) {
            const [, subjectId] = key.split('::');
            if (subjectId && strings.has(subjectId)) {
              pendingSubjectKey = key;
              break;
            }
          }
        }
      } else if (pendingSelect === 'decision') {
        for (const decision of state.historicalDecisions) {
          if (strings.has(decision.instanceId) && strings.has(decision.userId)) {
            pendingDecisionInstanceId = decision.instanceId;
            pendingDecisionUserId = decision.userId;
            break;
          }
        }
      }
      return chain;
    },
    orderBy() {
      return chain;
    },
    async limit(): Promise<unknown[]> {
      if (pendingSelect === 'employee' && pendingEmployeeId) {
        const managerId = state.managerByEmployee[pendingEmployeeId];
        pendingSelect = null;
        pendingEmployeeId = null;
        return managerId === undefined ? [] : [{ managerId }];
      }
      if (pendingSelect === 'instance' && pendingSubjectKey) {
        const isDirectId = pendingSubjectKey.startsWith('__id__::');
        const instanceId = isDirectId
          ? pendingSubjectKey.slice('__id__::'.length)
          : state.instanceForSubject[pendingSubjectKey];
        const currentApproverUserId =
          (instanceId && state.currentApproverByInstance[instanceId]) ?? null;
        pendingSelect = null;
        pendingSubjectKey = null;
        return instanceId ? [{ id: instanceId, currentApproverUserId }] : [];
      }
      if (pendingSelect === 'decision' && pendingDecisionInstanceId && pendingDecisionUserId) {
        const id = `${pendingDecisionInstanceId}-${pendingDecisionUserId}`;
        pendingSelect = null;
        pendingDecisionInstanceId = null;
        pendingDecisionUserId = null;
        return [{ id }];
      }
      pendingSelect = null;
      return [];
    },
  };

  return {
    select() {
      return chain;
    },
  } as unknown as Db;
}

function baseArgs(overrides: Partial<ApproverScopeArgs>): ApproverScopeArgs {
  return {
    callerEmployeeId: 'caller-emp',
    callerUserId: 'caller-user',
    callerRoles: ['manager'],
    targetEmployeeId: 'target-emp',
    ...overrides,
  };
}

describe('canViewRequestAsApprover — admin roles', () => {
  it('hr is always allowed without further checks', async () => {
    const db = buildMockDb({
      managerByEmployee: {},
      currentApproverByInstance: {},
      historicalDecisions: [],
      instanceForSubject: {},
    });
    const allowed = await canViewRequestAsApprover(
      db,
      baseArgs({ callerRoles: ['hr'], callerEmployeeId: null }),
    );
    expect(allowed).toBe(true);
  });

  it('system_admin is always allowed', async () => {
    const db = buildMockDb({
      managerByEmployee: {},
      currentApproverByInstance: {},
      historicalDecisions: [],
      instanceForSubject: {},
    });
    const allowed = await canViewRequestAsApprover(db, baseArgs({ callerRoles: ['system_admin'] }));
    expect(allowed).toBe(true);
  });
});

describe('canViewRequestAsApprover — manager/director scope (IDOR regression)', () => {
  it('manager with no relation to target is denied', async () => {
    const db = buildMockDb({
      managerByEmployee: { 'target-emp': 'other-manager' },
      currentApproverByInstance: {},
      historicalDecisions: [],
      instanceForSubject: {},
    });
    const allowed = await canViewRequestAsApprover(db, baseArgs({}));
    expect(allowed).toBe(false);
  });

  it('manager who is target.managerId is allowed', async () => {
    const db = buildMockDb({
      managerByEmployee: { 'target-emp': 'caller-emp' },
      currentApproverByInstance: {},
      historicalDecisions: [],
      instanceForSubject: {},
    });
    const allowed = await canViewRequestAsApprover(db, baseArgs({}));
    expect(allowed).toBe(true);
  });

  it('manager who is the currently assigned approver is allowed', async () => {
    const db = buildMockDb({
      managerByEmployee: { 'target-emp': 'someone-else' },
      currentApproverByInstance: { 'inst-1': 'caller-user' },
      historicalDecisions: [],
      instanceForSubject: { 'leave::subject-1': 'inst-1' },
    });
    const allowed = await canViewRequestAsApprover(
      db,
      baseArgs({ workflowReference: { requestType: 'leave', subjectId: 'subject-1' } }),
    );
    expect(allowed).toBe(true);
  });

  it('manager who historically decided on the workflow is allowed', async () => {
    const db = buildMockDb({
      managerByEmployee: { 'target-emp': 'someone-else' },
      currentApproverByInstance: { 'inst-1': 'next-approver' },
      historicalDecisions: [{ instanceId: 'inst-1', userId: 'caller-user' }],
      instanceForSubject: { 'leave::subject-1': 'inst-1' },
    });
    const allowed = await canViewRequestAsApprover(
      db,
      baseArgs({ workflowReference: { requestType: 'leave', subjectId: 'subject-1' } }),
    );
    expect(allowed).toBe(true);
  });
});

describe('canViewRequestAsApprover — owner short-circuit', () => {
  it('owner (caller === target employee) is allowed even without admin role', async () => {
    const db = buildMockDb({
      managerByEmployee: {},
      currentApproverByInstance: {},
      historicalDecisions: [],
      instanceForSubject: {},
    });
    const allowed = await canViewRequestAsApprover(
      db,
      baseArgs({
        callerEmployeeId: 'same-emp',
        targetEmployeeId: 'same-emp',
        callerRoles: ['employee'],
      }),
    );
    expect(allowed).toBe(true);
  });

  it('non-owner employee with no manager role is denied', async () => {
    const db = buildMockDb({
      managerByEmployee: {},
      currentApproverByInstance: {},
      historicalDecisions: [],
      instanceForSubject: {},
    });
    const allowed = await canViewRequestAsApprover(db, baseArgs({ callerRoles: ['employee'] }));
    expect(allowed).toBe(false);
  });
});

describe('canViewRequestAsApprover — assigned approver does not require manager-tier role', () => {
  // Workflow steps can route to a specific user / role / job_grade_at_least,
  // so the assigned approver does NOT have to carry a manager/director role.
  // The user-id assignment is itself the authorization.

  it('non-manager assigned via currentApproverUserId is allowed', async () => {
    const db = buildMockDb({
      managerByEmployee: { 'target-emp': 'someone-else' },
      currentApproverByInstance: { 'inst-1': 'caller-user' },
      historicalDecisions: [],
      instanceForSubject: { 'leave::subject-1': 'inst-1' },
    });
    const allowed = await canViewRequestAsApprover(
      db,
      baseArgs({
        callerRoles: ['employee'],
        callerEmployeeId: null,
        workflowReference: { requestType: 'leave', subjectId: 'subject-1' },
      }),
    );
    expect(allowed).toBe(true);
  });

  it('non-manager who historically decided is allowed', async () => {
    const db = buildMockDb({
      managerByEmployee: {},
      currentApproverByInstance: { 'inst-1': 'next-approver' },
      historicalDecisions: [{ instanceId: 'inst-1', userId: 'caller-user' }],
      instanceForSubject: { 'leave::subject-1': 'inst-1' },
    });
    const allowed = await canViewRequestAsApprover(
      db,
      baseArgs({
        callerRoles: ['employee'],
        callerEmployeeId: null,
        workflowReference: { requestType: 'leave', subjectId: 'subject-1' },
      }),
    );
    expect(allowed).toBe(true);
  });
});

describe('canViewRequestAsApprover — instanceId vs subject reference', () => {
  // GET /workflow/:id must authorize against the exact instance the caller
  // asked for, not the most-recent instance for the same subject. A later
  // cancel-and-resubmit creates a new instance — the old one's approver
  // history must still gate access to /workflow/<old-id>.

  it('authorizes against the requested instance id, not the subject-latest', async () => {
    const db = buildMockDb({
      managerByEmployee: {},
      currentApproverByInstance: {
        'inst-old': 'caller-user',
        'inst-new': 'someone-else',
      },
      historicalDecisions: [],
      // subject-latest is inst-new, but the caller asks for inst-old
      instanceForSubject: { 'leave::subject-1': 'inst-new' },
    });
    const allowed = await canViewRequestAsApprover(
      db,
      baseArgs({
        callerRoles: ['employee'],
        callerEmployeeId: null,
        workflowReference: { instanceId: 'inst-old' },
      }),
    );
    expect(allowed).toBe(true);
  });

  it('denies when caller is on subject-latest but not on the requested old instance', async () => {
    const db = buildMockDb({
      managerByEmployee: {},
      currentApproverByInstance: {
        'inst-old': 'someone-else',
        'inst-new': 'caller-user',
      },
      historicalDecisions: [],
      instanceForSubject: { 'leave::subject-1': 'inst-new' },
    });
    const allowed = await canViewRequestAsApprover(
      db,
      baseArgs({
        callerRoles: ['employee'],
        callerEmployeeId: null,
        workflowReference: { instanceId: 'inst-old' },
      }),
    );
    expect(allowed).toBe(false);
  });
});

describe('canViewRequestAsApproverOrFinance', () => {
  it('finance is allowed without owner or hierarchy check', async () => {
    const db = buildMockDb({
      managerByEmployee: {},
      currentApproverByInstance: {},
      historicalDecisions: [],
      instanceForSubject: {},
    });
    const allowed = await canViewRequestAsApproverOrFinance(
      db,
      baseArgs({ callerRoles: ['finance'], callerEmployeeId: null }),
    );
    expect(allowed).toBe(true);
  });

  it('non-finance, non-admin manager with no relation is still denied', async () => {
    const db = buildMockDb({
      managerByEmployee: { 'target-emp': 'other-manager' },
      currentApproverByInstance: {},
      historicalDecisions: [],
      instanceForSubject: {},
    });
    const allowed = await canViewRequestAsApproverOrFinance(db, baseArgs({}));
    expect(allowed).toBe(false);
  });
});
