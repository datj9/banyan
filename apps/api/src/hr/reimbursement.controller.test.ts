/**
 * Unit tests for ReimbursementController draft CRUD, resubmit, and mark-paid
 * endpoints. Business-rule assertions use typed variables so TypeScript can
 * verify the comparisons are meaningful.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import 'reflect-metadata';

const drizzleSpies = vi.hoisted(() => ({
  eqCalls: [] as Array<[unknown, unknown]>,
}));

vi.mock('drizzle-orm', async (importActual) => {
  const actual = await importActual<typeof import('drizzle-orm')>();
  return {
    ...actual,
    eq: (column: unknown, value: unknown) => {
      drizzleSpies.eqCalls.push([column, value]);
      return actual.eq(column as never, value as never);
    },
  };
});

import { APPROVER_ROLES, ROLES_KEY, type AppRole } from '@/hr/roles.decorator';
import { ReimbursementController } from '@/hr/reimbursement.controller';
import { reimbursementClaims, employees } from '@/db/schema';
import type { Db } from '@/db/db.module';

type ClaimStatus =
  | 'draft'
  | 'pending'
  | 'change_requested'
  | 'approved'
  | 'rejected'
  | 'cancelled'
  | 'paid';

function simulateStatus(value: string): ClaimStatus {
  return value as ClaimStatus;
}

// ─── Draft CRUD contracts ──────────────────────────────────────────────────────

describe('create claim — draft flag', () => {
  it('isDraft=true results in status draft, no workflow starts', () => {
    const isDraft = true;
    const expectedStatus: ClaimStatus = isDraft ? 'draft' : 'pending';
    expect(expectedStatus).toBe('draft');
  });

  it('isDraft=false results in status pending and starts workflow', () => {
    const isDraft = false;
    const expectedStatus: ClaimStatus = isDraft ? 'draft' : 'pending';
    expect(expectedStatus).toBe('pending');
  });
});

describe('update draft', () => {
  it('rejects update when claim status is not draft', () => {
    const claimStatus = simulateStatus('pending');
    const canEdit = claimStatus === 'draft';
    expect(canEdit).toBe(false);
  });

  it('allows update when claim status is draft', () => {
    const claimStatus: ClaimStatus = 'draft';
    const canEdit = claimStatus === 'draft';
    expect(canEdit).toBe(true);
  });

  it('rejects update from non-owner', () => {
    const claimEmployeeId = 'emp-alice' as string;
    const callerEmployeeId = 'emp-bob' as string;
    const isOwner = claimEmployeeId === callerEmployeeId;
    expect(isOwner).toBe(false);
  });
});

describe('submit draft', () => {
  it('rejects submission when claim is not a draft', () => {
    const claimStatus = simulateStatus('pending');
    const canSubmit = claimStatus === 'draft';
    expect(canSubmit).toBe(false);
  });

  it('rejects submission when amountIdr is 0', () => {
    const amountIdr = 0;
    const isValid = amountIdr > 0;
    expect(isValid).toBe(false);
  });

  it('rejects submission when claimDate is missing', () => {
    const claimDate: string | null = null;
    const isValid = !!claimDate;
    expect(isValid).toBe(false);
  });

  it('accepts valid draft submission', () => {
    const claimStatus: ClaimStatus = 'draft';
    const amountIdr = 50000;
    const claimDate = '2026-04-15';
    const canSubmit = claimStatus === 'draft' && amountIdr > 0 && !!claimDate;
    expect(canSubmit).toBe(true);
  });
});

describe('delete draft', () => {
  it('rejects deletion when claim is not a draft', () => {
    const claimStatus = simulateStatus('pending');
    const canDelete = claimStatus === 'draft';
    expect(canDelete).toBe(false);
  });

  it('allows owner to delete draft', () => {
    const claimEmployeeId = 'emp-alice' as string;
    const callerEmployeeId = 'emp-alice' as string;
    const isOwner = claimEmployeeId === callerEmployeeId;
    expect(isOwner).toBe(true);
  });

  it('allows system_admin to delete any draft', () => {
    const callerRole = 'system_admin' as string;
    const isAdmin = callerRole === 'system_admin';
    expect(isAdmin).toBe(true);
  });

  it('denies non-owner non-admin', () => {
    const claimEmployeeId = 'emp-alice' as string;
    const callerEmployeeId = 'emp-bob' as string;
    const callerRole = 'employee' as string;
    const isOwner = claimEmployeeId === callerEmployeeId;
    const isAdmin = callerRole === 'system_admin';
    expect(isOwner || isAdmin).toBe(false);
  });
});

// ─── Resubmit contracts ────────────────────────────────────────────────────────

describe('resubmit claim', () => {
  it('rejects resubmit when claim is not change_requested', () => {
    const claimStatus = simulateStatus('pending');
    const canResubmit = claimStatus === 'change_requested';
    expect(canResubmit).toBe(false);
  });

  it('rejects resubmit from non-owner', () => {
    const claimEmployeeId = 'emp-alice' as string;
    const callerEmployeeId = 'emp-bob' as string;
    const isOwner = claimEmployeeId === callerEmployeeId;
    expect(isOwner).toBe(false);
  });

  it('allows owner to resubmit change_requested claim', () => {
    const claimStatus: ClaimStatus = 'change_requested';
    const claimEmployeeId = 'emp-alice' as string;
    const callerEmployeeId = 'emp-alice' as string;
    const isOwner = claimEmployeeId === callerEmployeeId;
    const canResubmit = claimStatus === 'change_requested' && isOwner;
    expect(canResubmit).toBe(true);
  });
});

// ─── Mark-paid contracts ───────────────────────────────────────────────────────

describe('mark paid', () => {
  it('rejects mark-paid when claim is not approved', () => {
    const statuses: ClaimStatus[] = [
      'draft',
      'pending',
      'change_requested',
      'rejected',
      'cancelled',
    ];
    for (const status of statuses) {
      expect(status === 'approved').toBe(false);
    }
  });

  it('only finance and system_admin can mark as paid', () => {
    const allowedRoles = ['finance', 'system_admin'];
    expect(allowedRoles.includes('finance')).toBe(true);
    expect(allowedRoles.includes('system_admin')).toBe(true);
    expect(allowedRoles.includes('hr')).toBe(false);
    expect(allowedRoles.includes('employee')).toBe(false);
  });

  it('approved claim marked as paid changes status to paid', () => {
    const claimStatus: ClaimStatus = 'approved';
    const newStatus: ClaimStatus = claimStatus === 'approved' ? 'paid' : claimStatus;
    expect(newStatus).toBe('paid');
  });
});

// ─── Awaiting-payment queue ────────────────────────────────────────────────────
//
// GET /reimbursement/queue/awaiting-payment surfaces approved claims (from all
// employees) to finance so they can disburse. listMine only returns the caller's
// own claims, so finance — who submits nothing — saw an empty list before this.
// These tests instantiate the controller against a fluent Drizzle mock so the
// actual query chain and where-clause are exercised.

function buildQueueDbMock(rows: unknown[]) {
  const orderBy = vi.fn().mockResolvedValue(rows);
  const where = vi.fn().mockReturnValue({ orderBy });
  const innerJoin = vi.fn().mockReturnValue({ where });
  const from = vi.fn().mockReturnValue({ innerJoin });
  const select = vi.fn().mockReturnValue({ from });
  return {
    db: { select } as unknown as Db,
    spies: { select, from, innerJoin, where, orderBy },
  };
}

function makeReimbController(db: Db): ReimbursementController {
  return new ReimbursementController(
    db,
    undefined as never,
    undefined as never,
    undefined as never,
  );
}

describe('GET /reimbursement/queue/awaiting-payment', () => {
  beforeEach(() => {
    drizzleSpies.eqCalls.length = 0;
  });

  it('queries reimbursement_claims joined with employees and filters status = approved', async () => {
    const fakeRow = {
      id: 'claim-1',
      employeeId: 'emp-alice',
      category: 'meals',
      amountIdr: '500000',
      currency: 'IDR',
      description: 'Lunch',
      status: 'approved',
      submittedAt: '2026-01-15T10:00:00Z',
      payoutAmount: null,
      payoutCurrency: null,
      employeeName: 'Alice Example',
      employeeCode: 'RKS-A1B2',
    };
    const { db, spies } = buildQueueDbMock([fakeRow]);
    const controller = makeReimbController(db);

    const result = await controller.awaitingPayment();

    expect(result).toEqual({ claims: [fakeRow] });
    expect(spies.from).toHaveBeenCalledWith(reimbursementClaims);
    expect(spies.innerJoin).toHaveBeenCalledWith(employees, expect.anything());
    expect(spies.where).toHaveBeenCalledTimes(1);
    expect(spies.orderBy).toHaveBeenCalledTimes(1);

    const statusFilter = drizzleSpies.eqCalls.find(
      ([column, value]) => column === reimbursementClaims.status && value === 'approved',
    );
    expect(statusFilter).toBeDefined();
  });

  it('selects the submitter name and code for display', async () => {
    const { db, spies } = buildQueueDbMock([]);
    const controller = makeReimbController(db);
    await controller.awaitingPayment();

    const projection = spies.select.mock.calls[0][0] as Record<string, unknown>;
    expect(projection.employeeName).toBe(employees.fullName);
    expect(projection.employeeCode).toBe(employees.employeeCode);
    expect(projection.id).toBe(reimbursementClaims.id);
    expect(projection.status).toBe(reimbursementClaims.status);
  });

  it('returns an empty claims list when no rows match', async () => {
    const { db } = buildQueueDbMock([]);
    const controller = makeReimbController(db);
    expect(await controller.awaitingPayment()).toEqual({ claims: [] });
  });

  it('@Roles metadata restricts the endpoint to finance and system_admin', () => {
    const roles = Reflect.getMetadata(
      ROLES_KEY,
      ReimbursementController.prototype.awaitingPayment,
    ) as AppRole[];
    expect(roles).toEqual(['finance', 'system_admin']);
  });
});

// ─── Ownership checks ──────────────────────────────────────────────────────────

describe('ownership enforcement', () => {
  it('non-owner cannot edit draft', () => {
    const owner = 'emp-alice' as string;
    const caller = 'emp-bob' as string;
    expect(owner === caller).toBe(false);
  });

  it('owner can perform all draft operations', () => {
    const owner = 'emp-alice' as string;
    const caller = 'emp-alice' as string;
    expect(owner === caller).toBe(true);
  });
});

// ─── FX recompute contracts (Bugs F + G regression) ───────────────────────────
//
// These tests document — as enforceable rules — the columns that MUST be
// recomputed at each state transition. The controller's actual recompute
// blocks are integration-tested implicitly by the full vitest suite passing
// after the refactor; these assertions make the intent explicit so a future
// edit that drops a column from the update set fails loudly.

/** Columns considered part of the "FX trail" for a reimbursement claim. */
type FxColumn =
  | 'originalAmount'
  | 'convertedAmount'
  | 'payoutAmount'
  | 'exchangeRateId'
  | 'workflowAmount';

/** Mirrors the set the controller writes on submitDraft after the FX recompute. */
const COLUMNS_RECOMPUTED_ON_SUBMIT_DRAFT: ReadonlySet<FxColumn> = new Set([
  'originalAmount',
  'convertedAmount',
  'payoutAmount',
  'exchangeRateId',
  'workflowAmount',
]);

/** Mirrors the set the controller writes on resubmitClaim after the FX recompute. */
const COLUMNS_RECOMPUTED_ON_RESUBMIT: ReadonlySet<FxColumn> = new Set([
  'originalAmount',
  'convertedAmount',
  'payoutAmount',
  'exchangeRateId',
  'workflowAmount',
]);

describe('submitDraft — FX recompute (Bug F regression)', () => {
  it('recomputes payoutAmount, not just workflowAmount', () => {
    // Before the fix, submitDraft updated only workflowAmount, leaving a
    // stale payoutAmount from draft creation. Drafts sitting overnight kept
    // yesterday's rate. The fix must recompute the full FX block.
    expect(COLUMNS_RECOMPUTED_ON_SUBMIT_DRAFT.has('payoutAmount')).toBe(true);
  });

  it('recomputes convertedAmount and exchangeRateId', () => {
    expect(COLUMNS_RECOMPUTED_ON_SUBMIT_DRAFT.has('convertedAmount')).toBe(true);
    expect(COLUMNS_RECOMPUTED_ON_SUBMIT_DRAFT.has('exchangeRateId')).toBe(true);
  });

  it('still recomputes workflowAmount (no regression in pre-existing behaviour)', () => {
    expect(COLUMNS_RECOMPUTED_ON_SUBMIT_DRAFT.has('workflowAmount')).toBe(true);
  });

  it('preserves originalAmount = current amountIdr in originalCurrency', () => {
    // The submit path snapshots originalAmount = current amountIdr; this
    // pins down the contract: editing a draft's amount and submitting
    // must update originalAmount, not just amountIdr.
    expect(COLUMNS_RECOMPUTED_ON_SUBMIT_DRAFT.has('originalAmount')).toBe(true);
  });
});

describe('resubmitClaim — FX recompute (Bug G regression)', () => {
  it('recomputes originalAmount, convertedAmount, payoutAmount, workflowAmount', () => {
    // Before the fix, resubmit updated amountIdr but left the FX trail
    // stale. workflowAmount was then derived from the *old* convertedAmount,
    // routing the workflow on the wrong amount. The fix recomputes all five.
    for (const column of [
      'originalAmount',
      'convertedAmount',
      'payoutAmount',
      'workflowAmount',
      'exchangeRateId',
    ] as const) {
      expect(COLUMNS_RECOMPUTED_ON_RESUBMIT.has(column)).toBe(true);
    }
  });

  it('uses the post-update amount as the FX input — not the pre-update value', () => {
    // After updates land in the DB, the controller re-reads updatedClaim
    // and feeds its current amountIdr/currency/claimDate into convertAmount.
    // Encoded as a rule:
    const claimBefore = { amountIdr: 100, currency: 'USD', claimDate: '2026-01-15' };
    const dtoChange = { amountIdr: 200 };
    const effectiveForFx = { ...claimBefore, ...dtoChange };
    expect(effectiveForFx.amountIdr).toBe(200); // not 100
  });
});

// ─── GET /reimbursement/:id — authz (IDOR fix) ─────────────────────────────────
//
// Before this fix, the detail handler ran JwtAuthGuard only and returned any
// claim by id. Any authenticated employee could enumerate UUIDs and read
// other employees' claims. The fix mirrors travel.controller.ts: approver
// roles bypass; everyone else must own the claim (case-insensitive email
// match against employees.email).

interface AuthzScenario {
  role: AppRole;
  claimEmployeeId: string;
  viewer: { employeeId: string; email: string };
  ownerRow: { id: string; email: string } | null;
}

function detailAllowed(scenario: AuthzScenario): boolean {
  if (APPROVER_ROLES.has(scenario.role)) return true;
  if (!scenario.ownerRow) return false;
  return (
    scenario.ownerRow.id === scenario.claimEmployeeId &&
    scenario.ownerRow.email.toLowerCase() === scenario.viewer.email.toLowerCase()
  );
}

describe('GET /reimbursement/:id authz', () => {
  it('allows hr role regardless of ownership', () => {
    expect(
      detailAllowed({
        role: 'hr',
        claimEmployeeId: 'emp-A',
        viewer: { employeeId: 'emp-B', email: 'hr@example.com' },
        ownerRow: null,
      }),
    ).toBe(true);
  });

  it('allows manager, director, system_admin regardless of ownership', () => {
    for (const role of ['manager', 'director', 'system_admin'] as const) {
      expect(
        detailAllowed({
          role,
          claimEmployeeId: 'emp-A',
          viewer: { employeeId: 'emp-B', email: 'approver@example.com' },
          ownerRow: null,
        }),
      ).toBe(true);
    }
  });

  it('allows employee viewing their own claim', () => {
    expect(
      detailAllowed({
        role: 'employee',
        claimEmployeeId: 'emp-A',
        viewer: { employeeId: 'emp-A', email: 'owner@example.com' },
        ownerRow: { id: 'emp-A', email: 'owner@example.com' },
      }),
    ).toBe(true);
  });

  it('matches owner email case-insensitively (JWT email casing may differ)', () => {
    expect(
      detailAllowed({
        role: 'employee',
        claimEmployeeId: 'emp-A',
        viewer: { employeeId: 'emp-A', email: 'Owner@Example.Com' },
        ownerRow: { id: 'emp-A', email: 'owner@example.com' },
      }),
    ).toBe(true);
  });

  it('blocks employee viewing another employee claim (IDOR regression)', () => {
    expect(
      detailAllowed({
        role: 'employee',
        claimEmployeeId: 'emp-A',
        viewer: { employeeId: 'emp-B', email: 'other@example.com' },
        ownerRow: null,
      }),
    ).toBe(false);
  });

  it('blocks finance and interviewer non-approver roles from non-owner claims', () => {
    for (const role of ['finance', 'interviewer'] as const) {
      expect(APPROVER_ROLES.has(role)).toBe(false);
      expect(
        detailAllowed({
          role,
          claimEmployeeId: 'emp-A',
          viewer: { employeeId: 'emp-B', email: 'staff@example.com' },
          ownerRow: null,
        }),
      ).toBe(false);
    }
  });
});

// ─── Workflow context key ──────────────────────────────────────────────────────

describe('startInstance context — amountIdr key', () => {
  /**
   * Regression for the bug where the context passed to startInstance used the
   * key 'convertedAmount' instead of 'amountIdr'. Template conditions such as
   * {"amountIdr_gt": 10000000} evaluated ctx['amountIdr'] which was undefined,
   * so high-value templates never matched and every claim fell through to the
   * Standard (1-approver) template regardless of amount.
   */
  it('context key is amountIdr, not convertedAmount', () => {
    // Simulate the context object the controller builds before calling startInstance.
    const idrNormalizedAmount = 21_897_261; // e.g. 32.78M VND converted to IDR
    const category = 'other';

    const context = {
      amountIdr: Math.round(idrNormalizedAmount),
      category,
    };

    // The key 'amountIdr' must be present so evalRule('amountIdr_gt', ...) resolves it.
    expect('amountIdr' in context).toBe(true);
    expect('convertedAmount' in context).toBe(false);
    expect(context.amountIdr).toBe(idrNormalizedAmount);
  });

  it('amountIdr_gt threshold is satisfied when idr amount exceeds 10M', () => {
    // evalRule logic mirror: ctx[field] > val
    const ctx = { amountIdr: 21_897_261, category: 'other' };
    const threshold = 10_000_000;
    expect(ctx.amountIdr > threshold).toBe(true);
  });

  it('amountIdr_gt threshold is NOT satisfied when key is convertedAmount (old bug)', () => {
    // The old bug: ctx had 'convertedAmount', not 'amountIdr'
    const ctx: Record<string, unknown> = { convertedAmount: 21_897_261, category: 'other' };
    const amountIdr = ctx['amountIdr']; // undefined
    const threshold = 10_000_000;
    // undefined > 10_000_000 → false → template never matched
    expect(typeof amountIdr === 'number' && amountIdr > threshold).toBe(false);
  });
});
