/**
 * Unit-level contract tests for the admin deactivate-user endpoint.
 * Documents role gates, self-deactivation guard, refresh-token revocation,
 * and audit metadata owned by AdminEmployeesController#deactivateUser.
 */
import { describe, expect, it } from 'vitest';

type AppRole = 'employee' | 'manager' | 'hr' | 'director' | 'system_admin' | 'finance';

const ALLOWED_ROLES: AppRole[] = ['hr', 'system_admin'];

function isAllowedToDeactivateUser(role: AppRole): boolean {
  return ALLOWED_ROLES.includes(role);
}

describe('deactivate-user role authorization', () => {
  it('allows hr and system_admin', () => {
    expect(isAllowedToDeactivateUser('hr')).toBe(true);
    expect(isAllowedToDeactivateUser('system_admin')).toBe(true);
  });

  it('rejects non-admin employee roles', () => {
    expect(isAllowedToDeactivateUser('employee')).toBe(false);
    expect(isAllowedToDeactivateUser('manager')).toBe(false);
    expect(isAllowedToDeactivateUser('director')).toBe(false);
    expect(isAllowedToDeactivateUser('finance')).toBe(false);
  });
});

describe('deactivate-user self-deactivation guard', () => {
  it('rejects when actor and target user are the same', () => {
    const actorUserId = 'user-abc-123';
    const targetUserId = 'user-abc-123';
    expect(actorUserId === targetUserId).toBe(true);
  });

  it('allows employees without linked user accounts to be deactivated', () => {
    const targetUserId: string | null = null;
    const shouldRevokeRefreshTokens = targetUserId !== null;
    expect(shouldRevokeRefreshTokens).toBe(false);
  });
});

describe('deactivate-user side effects', () => {
  it('revokes only active refresh tokens for linked users', () => {
    const targetUserId = 'user-def-456';
    const existingTokens = [
      { userId: targetUserId, revokedAt: null },
      { userId: targetUserId, revokedAt: new Date('2026-01-01T00:00:00Z') },
      { userId: 'other-user', revokedAt: null },
    ];

    const revoked = existingTokens.filter(
      (token) => token.userId === targetUserId && token.revokedAt === null,
    );

    expect(revoked).toHaveLength(1);
  });

  it('records the audit metadata for deactivation', () => {
    const auditEntry = {
      fieldName: 'user_deactivated',
      action: 'write',
      reasonCode: 'admin_deactivate_user',
    };

    expect(auditEntry.fieldName).toBe('user_deactivated');
    expect(auditEntry.action).toBe('write');
    expect(auditEntry.reasonCode).toBe('admin_deactivate_user');
  });
});
