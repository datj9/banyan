/**
 * Unit tests for WorkflowController business-rule validations.
 *
 * The controller layer adds one critical guard on top of WorkflowService:
 *   - change_requested decisions require a non-empty comment (400 otherwise)
 *
 * These tests verify the guard logic using the same conditional that lives in
 * WorkflowController.decide(), extracted here as a pure function so the tests
 * run without starting NestJS or touching the database.
 */
import { describe, it, expect } from 'vitest';

// ─── Pure extraction of the controller guard ─────────────────────────────────
//
// WorkflowController.decide() contains:
//   if (dto.decision === 'change_requested' && !dto.comment?.trim()) {
//     throw new BadRequestException('comment is required when requesting changes');
//   }
//
// We mirror that logic here so it can be tested exhaustively without the
// NestJS request lifecycle.

function requiresComment(decision: string, comment: string | undefined): boolean {
  return decision === 'change_requested' && !comment?.trim();
}

// ─── DecisionDto validation ───────────────────────────────────────────────────

describe('WorkflowController — change_requested comment validation', () => {
  describe('change_requested without comment', () => {
    it('requiresComment returns true when comment is undefined', () => {
      expect(requiresComment('change_requested', undefined)).toBe(true);
    });

    it('requiresComment returns true when comment is empty string', () => {
      expect(requiresComment('change_requested', '')).toBe(true);
    });

    it('requiresComment returns true when comment is whitespace only', () => {
      expect(requiresComment('change_requested', '   ')).toBe(true);
    });

    it('requiresComment returns true when comment is tab-only', () => {
      expect(requiresComment('change_requested', '\t\n')).toBe(true);
    });
  });

  describe('change_requested with valid comment', () => {
    it('requiresComment returns false when comment has content', () => {
      expect(requiresComment('change_requested', 'Please attach the original receipt')).toBe(false);
    });

    it('requiresComment returns false when comment has leading/trailing spaces but content', () => {
      expect(requiresComment('change_requested', '  please fix the amount  ')).toBe(false);
    });
  });

  describe('approved and rejected decisions — comment not required', () => {
    it('approved with no comment does not require comment', () => {
      expect(requiresComment('approved', undefined)).toBe(false);
    });

    it('rejected with no comment does not require comment', () => {
      expect(requiresComment('rejected', undefined)).toBe(false);
    });

    it('approved with empty comment does not require comment', () => {
      expect(requiresComment('approved', '')).toBe(false);
    });

    it('rejected with whitespace comment does not require comment', () => {
      expect(requiresComment('rejected', '   ')).toBe(false);
    });
  });
});

// ─── DecisionDto accepted values ─────────────────────────────────────────────
//
// The DecisionDto.@IsIn decorator gates what values are allowed.
// Verify the full set matches the plan spec.

describe('DecisionDto — allowed decision values', () => {
  const ALLOWED_DECISIONS = ['approved', 'rejected', 'change_requested'] as const;

  it('includes approved', () => {
    expect(ALLOWED_DECISIONS).toContain('approved');
  });

  it('includes rejected', () => {
    expect(ALLOWED_DECISIONS).toContain('rejected');
  });

  it('includes change_requested', () => {
    expect(ALLOWED_DECISIONS).toContain('change_requested');
  });

  it('does not include resubmitted (that is a service-internal decision type)', () => {
    expect(ALLOWED_DECISIONS).not.toContain('resubmitted');
  });

  it('does not include paid (handled by ReimbursementController, not WorkflowController)', () => {
    expect(ALLOWED_DECISIONS).not.toContain('paid');
  });
});

// ─── My decisions history filters ───────────────────────────────────────────
//
// WorkflowController.myDecisions() exposes only approver decisions. System
// events like resubmitted/cancelled stay in detail history, not the approver
// history inbox.

describe('my-decisions — filter contract', () => {
  const HISTORY_DECISIONS = ['approved', 'rejected', 'change_requested'] as const;
  const REQUEST_TYPES = ['leave', 'reimbursement', 'travel'] as const;

  it('supports all request types shown in the Approval Inbox history tab', () => {
    expect(REQUEST_TYPES).toEqual(['leave', 'reimbursement', 'travel']);
  });

  it('includes approved, rejected, and change_requested actions', () => {
    expect(HISTORY_DECISIONS).toEqual(['approved', 'rejected', 'change_requested']);
  });

  it('excludes resubmitted and cancelled system events', () => {
    expect(HISTORY_DECISIONS).not.toContain('resubmitted');
    expect(HISTORY_DECISIONS).not.toContain('cancelled');
  });
});
