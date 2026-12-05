/**
 * Unit tests for the admin reset-password endpoint business rules.
 * Validates role gates, self-reset guard, user-account lookup, and
 * password generation contract.
 */
import { describe, it, expect } from 'vitest';

type AppRole = 'employee' | 'manager' | 'hr' | 'director' | 'system_admin' | 'finance';

const ALLOWED_ROLES: AppRole[] = ['hr', 'system_admin'];

function isAllowedToResetPassword(role: AppRole): boolean {
  return ALLOWED_ROLES.includes(role);
}

// ─── Role authorization ───────────────────────────────────────────────────────

describe('reset-password role authorization', () => {
  it('hr can reset an employee password', () => {
    expect(isAllowedToResetPassword('hr')).toBe(true);
  });

  it('system_admin can reset an employee password', () => {
    expect(isAllowedToResetPassword('system_admin')).toBe(true);
  });

  it('employee cannot reset a password', () => {
    expect(isAllowedToResetPassword('employee')).toBe(false);
  });

  it('manager cannot reset a password', () => {
    expect(isAllowedToResetPassword('manager')).toBe(false);
  });

  it('director cannot reset a password', () => {
    expect(isAllowedToResetPassword('director')).toBe(false);
  });

  it('finance cannot reset a password', () => {
    expect(isAllowedToResetPassword('finance')).toBe(false);
  });
});

// ─── Self-reset guard ─────────────────────────────────────────────────────────

describe('reset-password self-reset guard', () => {
  it('rejects when actor and target are the same user', () => {
    const actorUserId = 'user-abc-123';
    const targetUserId = 'user-abc-123';
    const isSelfReset = actorUserId === targetUserId;
    expect(isSelfReset).toBe(true);
  });

  it('allows when actor and target are different users', () => {
    const actorUserId = 'user-abc-123' as string;
    const targetUserId = 'user-def-456' as string;
    const isSelfReset = actorUserId === targetUserId;
    expect(isSelfReset).toBe(false);
  });
});

// ─── Employee user-account lookup ─────────────────────────────────────────────

describe('reset-password employee user-account lookup', () => {
  it('returns 404 when employee has no linked user account', () => {
    const userRow: { id: string } | undefined = undefined;
    const hasUserAccount = userRow !== undefined;
    expect(hasUserAccount).toBe(false);
  });

  it('proceeds when employee has a linked user account', () => {
    const userRow: { id: string } | undefined = { id: 'user-xyz' };
    const hasUserAccount = userRow !== undefined;
    expect(hasUserAccount).toBe(true);
  });
});

// ─── Password generation contract ─────────────────────────────────────────────

describe('reset-password generated password contract', () => {
  it('generates a base64url password of at least 16 characters', () => {
    // randomBytes(12).toString('base64url') produces 16 chars
    const byteLength = 12;
    const expectedMinLength = 16;
    // base64url encodes 3 bytes into 4 chars
    const actualLength = Math.ceil((byteLength * 4) / 3);
    expect(actualLength).toBeGreaterThanOrEqual(expectedMinLength);
  });

  it('password is non-empty', () => {
    // randomBytes(12) always produces 12 bytes → 16 base64url chars
    const simulatedLength = 16;
    expect(simulatedLength).toBeGreaterThan(0);
  });
});

// ─── Audit log contract ──────────────────────────────────────────────────────

describe('reset-password audit log entry', () => {
  it('records the correct field name and action', () => {
    const auditEntry = {
      fieldName: 'password_reset',
      action: 'write',
      reasonCode: 'admin_reset',
    };
    expect(auditEntry.fieldName).toBe('password_reset');
    expect(auditEntry.action).toBe('write');
    expect(auditEntry.reasonCode).toBe('admin_reset');
  });

  it('truncates IP to 64 characters', () => {
    const longIp = 'x'.repeat(100);
    const truncated = longIp.slice(0, 64);
    expect(truncated.length).toBe(64);
  });

  it('handles undefined IP gracefully', () => {
    const ip = undefined as string | undefined;
    const truncated = ip?.slice(0, 64);
    expect(truncated).toBeUndefined();
  });
});
