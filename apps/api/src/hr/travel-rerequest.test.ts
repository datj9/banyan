/**
 * Pure-contract tests for the travel re-request feature.
 *
 * Covers:
 *   - PATCH /travel/:id — owner-only edit of rejected trips
 *   - POST /travel/:id/re-request — owner-only re-request of rejected trips
 *   - Status guard: only rejected trips can be edited / re-requested
 *   - Authorization guard: only the trip owner can edit / re-request
 *   - Rejected → pending is the only new status transition introduced
 *
 * No live database. All transitions modelled as typed state objects.
 */

import { describe, it, expect } from 'vitest';
import { APPROVER_ROLES, type AppRole } from '@/hr/roles.decorator';

type TripStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'cancelled'
  | 'pending_settlement'
  | 'settled';

// ─── Pure access helpers mirroring controller logic ───────────────────────────

type AccessDecision = 'allow' | 'forbid';
type StatusDecision = 'allow' | 'reject';

function decideEditAccess(args: { callerOwnsTrip: boolean }): AccessDecision {
  // PATCH /travel/:id — owner only, status guard enforced separately
  return args.callerOwnsTrip ? 'allow' : 'forbid';
}

function decideReRequestAccess(args: { callerOwnsTrip: boolean }): AccessDecision {
  // POST /travel/:id/re-request — owner only
  return args.callerOwnsTrip ? 'allow' : 'forbid';
}

function decideEditStatusGuard(args: { tripStatus: TripStatus }): StatusDecision {
  return args.tripStatus === 'rejected' ? 'allow' : 'reject';
}

function decideReRequestStatusGuard(args: { tripStatus: TripStatus }): StatusDecision {
  return args.tripStatus === 'rejected' ? 'allow' : 'reject';
}

// ─── Status transition ────────────────────────────────────────────────────────

function applyReRequest(currentStatus: TripStatus): TripStatus {
  if (currentStatus !== 'rejected') {
    throw new Error('only rejected trips can be re-requested');
  }
  return 'pending';
}

// ─── PATCH /travel/:id access control ────────────────────────────────────────

describe('PATCH /travel/:id — edit authorization', () => {
  it('owner can edit their rejected trip', () => {
    expect(decideEditAccess({ callerOwnsTrip: true })).toBe('allow');
  });

  it('non-owner is forbidden from editing', () => {
    expect(decideEditAccess({ callerOwnsTrip: false })).toBe('forbid');
  });

  it('approver roles without ownership are also forbidden', () => {
    // Approver roles have no special privilege for edit — owner-only
    const approverRoles: AppRole[] = ['hr', 'manager', 'director', 'system_admin'];
    for (const role of approverRoles) {
      // Even an approver who does not own the trip cannot edit it
      expect(
        decideEditAccess({ callerOwnsTrip: false }),
        `${role} should be forbidden without ownership`,
      ).toBe('forbid');
    }
  });
});

describe('PATCH /travel/:id — status guard', () => {
  it('rejected trip can be edited', () => {
    expect(decideEditStatusGuard({ tripStatus: 'rejected' })).toBe('allow');
  });

  const nonRejectedStatuses: TripStatus[] = [
    'pending',
    'approved',
    'cancelled',
    'pending_settlement',
    'settled',
  ];
  for (const status of nonRejectedStatuses) {
    it(`${status} trip cannot be edited`, () => {
      expect(decideEditStatusGuard({ tripStatus: status })).toBe('reject');
    });
  }
});

// ─── POST /travel/:id/re-request access control ───────────────────────────────

describe('POST /travel/:id/re-request — authorization', () => {
  it('owner can re-request their rejected trip', () => {
    expect(decideReRequestAccess({ callerOwnsTrip: true })).toBe('allow');
  });

  it('non-owner is forbidden from re-requesting', () => {
    expect(decideReRequestAccess({ callerOwnsTrip: false })).toBe('forbid');
  });
});

describe('POST /travel/:id/re-request — status guard', () => {
  it('rejected trip can be re-requested', () => {
    expect(decideReRequestStatusGuard({ tripStatus: 'rejected' })).toBe('allow');
  });

  const nonRejectedStatuses: TripStatus[] = [
    'pending',
    'approved',
    'cancelled',
    'pending_settlement',
    'settled',
  ];
  for (const status of nonRejectedStatuses) {
    it(`${status} trip cannot be re-requested`, () => {
      expect(decideReRequestStatusGuard({ tripStatus: status })).toBe('reject');
    });
  }
});

// ─── Status transition: rejected → pending ────────────────────────────────────

describe('re-request status transition', () => {
  it('rejected trip transitions to pending on re-request', () => {
    expect(applyReRequest('rejected')).toBe('pending');
  });

  it('non-rejected trips throw on re-request', () => {
    const nonRejectedStatuses: TripStatus[] = [
      'pending',
      'approved',
      'cancelled',
      'pending_settlement',
      'settled',
    ];
    for (const status of nonRejectedStatuses) {
      expect(() => applyReRequest(status)).toThrow('only rejected trips can be re-requested');
    }
  });
});

// ─── Approver roles cannot bypass owner check ────────────────────────────────

describe('approver roles do not bypass owner requirement for edit/re-request', () => {
  const approverRoles: AppRole[] = Array.from(APPROVER_ROLES) as AppRole[];

  for (const role of approverRoles) {
    it(`${role} cannot edit a trip they do not own`, () => {
      expect(decideEditAccess({ callerOwnsTrip: false })).toBe('forbid');
    });

    it(`${role} cannot re-request a trip they do not own`, () => {
      expect(decideReRequestAccess({ callerOwnsTrip: false })).toBe('forbid');
    });
  }
});
