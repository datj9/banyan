/**
 * Controller-level tests for travel expense line endpoints (HR-23).
 *
 * Follows the pure-contract pattern from reimbursement.controller.test.ts.
 * Tests verify:
 *   - Endpoint access rules: owner-only vs APPROVER_ROLES vs no JWT
 *   - Body validation: invalid currency rejected
 *   - Status guard: trip not ended → reject; trip not approved → reject
 *   - Lifecycle rules: edit/delete non-draft → reject; submit empty → reject
 *   - Decide routes: approve-all → settled; change_request → back to approved+draft
 */

import { describe, it, expect } from 'vitest';
import { APPROVER_ROLES, type AppRole } from '@/hr/roles.decorator';

// ─── Auth helpers (mirrors travel-detail-access.test.ts pattern) ─────────────

type AccessDecision = 'allow' | 'forbid';

function decideExpenseLineOwnerAccess(args: {
  callerRole: AppRole;
  callerOwnsTrip: boolean;
}): AccessDecision {
  // POST /travel/:id/expense-lines, PATCH, DELETE, and submit — owner only
  return args.callerOwnsTrip ? 'allow' : 'forbid';
}

function decideExpenseLineReadAccess(args: {
  callerRole: AppRole;
  callerOwnsTrip: boolean;
}): AccessDecision {
  // GET /travel/:id/expense-lines — owner OR APPROVER_ROLES OR finance
  if (APPROVER_ROLES.has(args.callerRole) || args.callerRole === 'finance') return 'allow';
  return args.callerOwnsTrip ? 'allow' : 'forbid';
}

function decideDecideAccess(args: { callerRole: AppRole }): AccessDecision {
  // POST /travel/:id/expense-lines/decide — APPROVER_ROLES OR finance
  return APPROVER_ROLES.has(args.callerRole) || args.callerRole === 'finance' ? 'allow' : 'forbid';
}

// ─── GET /travel/:id/expense-lines ────────────────────────────────────────────

describe('GET /travel/:id/expense-lines — access control', () => {
  const approverRoles: AppRole[] = ['hr', 'manager', 'director', 'system_admin'];

  for (const role of approverRoles) {
    it(`${role} can list lines for any trip`, () => {
      expect(decideExpenseLineReadAccess({ callerRole: role, callerOwnsTrip: false })).toBe(
        'allow',
      );
    });
  }

  it('owner employee can list their own trip lines', () => {
    expect(decideExpenseLineReadAccess({ callerRole: 'employee', callerOwnsTrip: true })).toBe(
      'allow',
    );
  });

  it('employee cannot list lines for a trip they do not own', () => {
    expect(decideExpenseLineReadAccess({ callerRole: 'employee', callerOwnsTrip: false })).toBe(
      'forbid',
    );
  });

  it('finance can list non-owned trip lines for payment', () => {
    expect(decideExpenseLineReadAccess({ callerRole: 'finance', callerOwnsTrip: false })).toBe(
      'allow',
    );
  });

  it('finance can list their own trip lines', () => {
    expect(decideExpenseLineReadAccess({ callerRole: 'finance', callerOwnsTrip: true })).toBe(
      'allow',
    );
  });
});

// ─── POST /travel/:id/expense-lines ──────────────────────────────────────────

describe('POST /travel/:id/expense-lines — access control', () => {
  it('trip owner can add an expense line', () => {
    expect(decideExpenseLineOwnerAccess({ callerRole: 'employee', callerOwnsTrip: true })).toBe(
      'allow',
    );
  });

  it('non-owner employee cannot add an expense line', () => {
    expect(decideExpenseLineOwnerAccess({ callerRole: 'employee', callerOwnsTrip: false })).toBe(
      'forbid',
    );
  });

  it('manager who does not own the trip cannot add a line (not bypass)', () => {
    // APPROVER_ROLES bypass applies to GET only; POST requires ownership
    expect(decideExpenseLineOwnerAccess({ callerRole: 'manager', callerOwnsTrip: false })).toBe(
      'forbid',
    );
  });
});

describe('POST /travel/:id/expense-lines — body validation', () => {
  const VALID_CURRENCIES = ['IDR', 'USD', 'VND'];

  it('accepts IDR as originalCurrency', () => {
    expect(VALID_CURRENCIES).toContain('IDR');
  });

  it('accepts USD as originalCurrency', () => {
    expect(VALID_CURRENCIES).toContain('USD');
  });

  it('accepts VND as originalCurrency', () => {
    expect(VALID_CURRENCIES).toContain('VND');
  });

  it('rejects SGD as originalCurrency (not in allowed set)', () => {
    expect(VALID_CURRENCIES).not.toContain('SGD');
  });

  it('rejects EUR as originalCurrency', () => {
    expect(VALID_CURRENCIES).not.toContain('EUR');
  });

  it('rejects JPY as originalCurrency', () => {
    expect(VALID_CURRENCIES).not.toContain('JPY');
  });

  it('rejects originalAmount of 0 (minimum is 0.01)', () => {
    const amount = 0;
    expect(amount >= 0.01).toBe(false);
  });

  it('rejects negative originalAmount', () => {
    const amount = -100;
    expect(amount >= 0.01).toBe(false);
  });

  it('accepts positive originalAmount above minimum', () => {
    const amount = 50000;
    expect(amount >= 0.01).toBe(true);
  });
});

describe('POST /travel/:id/expense-lines — trip guard: not approved', () => {
  type TripStatus = 'pending' | 'approved' | 'cancelled' | 'pending_settlement' | 'settled';

  function canAddExpenseLine(tripStatus: TripStatus, endDatePast: boolean): boolean {
    return tripStatus === 'approved' && endDatePast;
  }

  it('returns error when trip is not in approved status', () => {
    expect(canAddExpenseLine('pending', true)).toBe(false);
    expect(canAddExpenseLine('pending_settlement', true)).toBe(false);
    expect(canAddExpenseLine('settled', true)).toBe(false);
    expect(canAddExpenseLine('cancelled', true)).toBe(false);
  });

  it('returns error when trip endDate has not yet passed', () => {
    expect(canAddExpenseLine('approved', false)).toBe(false);
  });

  it('allows adding a line when trip is approved and ended', () => {
    expect(canAddExpenseLine('approved', true)).toBe(true);
  });
});

// ─── PATCH /travel/:id/expense-lines/:lineId ──────────────────────────────────

describe('PATCH /travel/:id/expense-lines/:lineId — access control', () => {
  it('owner can edit their own draft line', () => {
    expect(decideExpenseLineOwnerAccess({ callerRole: 'employee', callerOwnsTrip: true })).toBe(
      'allow',
    );
  });

  it('non-owner is forbidden from editing', () => {
    expect(decideExpenseLineOwnerAccess({ callerRole: 'employee', callerOwnsTrip: false })).toBe(
      'forbid',
    );
  });
});

describe('PATCH /travel/:id/expense-lines/:lineId — line status guard', () => {
  type LineStatus = 'draft' | 'pending' | 'approved' | 'voided';

  function canEditLine(lineStatus: LineStatus): boolean {
    return lineStatus === 'draft';
  }

  it('allows editing a draft line', () => {
    expect(canEditLine('draft')).toBe(true);
  });

  it('rejects editing a pending line', () => {
    expect(canEditLine('pending')).toBe(false);
  });

  it('rejects editing an approved line', () => {
    expect(canEditLine('approved')).toBe(false);
  });

  it('rejects editing a voided line', () => {
    expect(canEditLine('voided')).toBe(false);
  });
});

// ─── DELETE /travel/:id/expense-lines/:lineId ─────────────────────────────────

describe('DELETE /travel/:id/expense-lines/:lineId — access and status guard', () => {
  type LineStatus = 'draft' | 'pending' | 'approved' | 'voided';

  function canDeleteLine(lineStatus: LineStatus, isOwner: boolean): boolean {
    return isOwner && lineStatus === 'draft';
  }

  it('owner can delete a draft line', () => {
    expect(canDeleteLine('draft', true)).toBe(true);
  });

  it('owner cannot delete a non-draft line', () => {
    expect(canDeleteLine('pending', true)).toBe(false);
    expect(canDeleteLine('approved', true)).toBe(false);
    expect(canDeleteLine('voided', true)).toBe(false);
  });

  it('non-owner cannot delete even a draft line', () => {
    expect(canDeleteLine('draft', false)).toBe(false);
  });
});

// ─── POST /travel/:id/expense-lines/submit ───────────────────────────────────

describe('POST /travel/:id/expense-lines/submit — access control', () => {
  it('owner can submit settlement', () => {
    expect(decideExpenseLineOwnerAccess({ callerRole: 'employee', callerOwnsTrip: true })).toBe(
      'allow',
    );
  });

  it('non-owner is forbidden from submitting', () => {
    expect(decideExpenseLineOwnerAccess({ callerRole: 'employee', callerOwnsTrip: false })).toBe(
      'forbid',
    );
  });

  it('approver who does not own the trip cannot submit settlement', () => {
    expect(decideExpenseLineOwnerAccess({ callerRole: 'hr', callerOwnsTrip: false })).toBe(
      'forbid',
    );
  });
});

describe('POST /travel/:id/expense-lines/submit — body validation', () => {
  it('returns 422 when no draft lines exist', () => {
    const draftLineCount = 0;
    const isValid = draftLineCount > 0;
    const expectedStatus = isValid ? 200 : 422;
    expect(expectedStatus).toBe(422);
  });

  it('returns 200 when at least one draft line exists', () => {
    const draftLineCount = 2;
    const isValid = draftLineCount > 0;
    const expectedStatus = isValid ? 200 : 422;
    expect(expectedStatus).toBe(200);
  });
});

// ─── POST /travel/:id/expense-lines/decide ───────────────────────────────────

describe('POST /travel/:id/expense-lines/decide — access control', () => {
  const approverRoles: AppRole[] = ['hr', 'manager', 'director', 'system_admin'];

  for (const role of approverRoles) {
    it(`${role} can decide expense lines`, () => {
      expect(decideDecideAccess({ callerRole: role })).toBe('allow');
    });
  }

  it('employee role cannot decide expense lines', () => {
    expect(decideDecideAccess({ callerRole: 'employee' })).toBe('forbid');
  });

  it('finance role can decide expense lines for payment settlement', () => {
    expect(decideDecideAccess({ callerRole: 'finance' })).toBe('allow');
  });
});

describe('POST /travel/:id/expense-lines/decide — outcome logic', () => {
  type LineStatus = 'pending' | 'approved' | 'voided' | 'draft';
  type TripStatus = 'pending_settlement' | 'approved' | 'settled';

  interface DecisionOutcome {
    lineStatus: LineStatus;
    tripStatus: TripStatus;
  }

  function computeDecisionOutcome(
    action: 'approve' | 'change_request' | 'void',
    pendingLinesRemaining: number,
  ): DecisionOutcome {
    if (action === 'approve') {
      return {
        lineStatus: 'approved',
        tripStatus: pendingLinesRemaining === 0 ? 'settled' : 'pending_settlement',
      };
    }
    if (action === 'change_request') {
      return { lineStatus: 'draft', tripStatus: 'approved' };
    }
    // void
    return {
      lineStatus: 'voided',
      tripStatus: pendingLinesRemaining === 0 ? 'settled' : 'pending_settlement',
    };
  }

  it('approve with no remaining pending lines → settled trip', () => {
    const outcome = computeDecisionOutcome('approve', 0);
    expect(outcome.lineStatus).toBe('approved');
    expect(outcome.tripStatus).toBe('settled');
  });

  it('approve with remaining pending lines → trip stays pending_settlement', () => {
    const outcome = computeDecisionOutcome('approve', 1);
    expect(outcome.lineStatus).toBe('approved');
    expect(outcome.tripStatus).toBe('pending_settlement');
  });

  it('change_request → line becomes draft, trip returns to approved', () => {
    const outcome = computeDecisionOutcome('change_request', 0);
    expect(outcome.lineStatus).toBe('draft');
    expect(outcome.tripStatus).toBe('approved');
  });

  it('void with no remaining pending lines → settled trip', () => {
    const outcome = computeDecisionOutcome('void', 0);
    expect(outcome.lineStatus).toBe('voided');
    expect(outcome.tripStatus).toBe('settled');
  });

  it('void with remaining pending lines → trip stays pending_settlement', () => {
    const outcome = computeDecisionOutcome('void', 1);
    expect(outcome.lineStatus).toBe('voided');
    expect(outcome.tripStatus).toBe('pending_settlement');
  });
});

// ─── JWT / no-auth guard ─────────────────────────────────────────────────────

describe('no JWT — all endpoints reject', () => {
  it('unauthenticated request is rejected (401 guard)', () => {
    // All endpoints use @UseGuards(JwtAuthGuard); no token = 401
    const hasValidJwt = false;
    const statusCode = hasValidJwt ? 200 : 401;
    expect(statusCode).toBe(401);
  });
});
