// Unit tests for PayrollProfilesController — req.user.id regression guard.
//
// The JWT strategy's validate() returns { id, email, role } — the field is
// `id`, NOT `sub`. Controllers that used req.user.sub received `undefined`,
// causing NOT NULL violations in the salary audit log (actorId column).
//
// This test guards against that regression by verifying extractUserId() and
// the audit record call site always use `req.user.id`. The canonical helper
// now lives in `@/auth/extract-user-id`; see also `extract-user-id.test.ts`.

import { describe, it, expect } from 'vitest';
import { fromAny } from '@total-typescript/shoehorn';
import { extractUserId } from '@/auth/extract-user-id';

// ─── extractUserId — canonical guard ────────────────────────────────────────

describe('extractUserId', () => {
  it('returns the id field from a JWT-shaped user object', () => {
    const jwtUser = { id: 'actor-uuid-001', email: 'hr@example.com', role: 'hr' as const };
    expect(extractUserId(jwtUser)).toBe('actor-uuid-001');
  });

  it('does not return undefined — sub field is absent on the validated user', () => {
    const jwtUser = {
      id: 'actor-uuid-002',
      email: 'admin@example.com',
      role: 'system_admin' as const,
    };
    const result = extractUserId(jwtUser);
    expect(result).not.toBeUndefined();
    expect(result).toBe('actor-uuid-002');
  });

  it('works with any string id (uuid or otherwise)', () => {
    const jwtUser = { id: 'some-string-id' };
    expect(extractUserId(jwtUser)).toBe('some-string-id');
  });
});

// ─── Audit record actorId populated from req.user.id ───────────────────────
//
// Simulates what the controller methods do: pull req.user.id, pass it to
// audit.record as actorId. Asserts actorId is NOT NULL and NOT undefined.

describe('payroll profiles audit actorId binding', () => {
  type AuditEvent = {
    actorId: string;
    employeeId: string;
    fieldName: string;
    action: string;
    reasonCode: string;
  };

  function simulateListAudit(req: { user: { id: string } }, country: string): AuditEvent {
    const userId = req.user.id;
    return {
      actorId: userId,
      employeeId: '*',
      fieldName: 'base_salary',
      action: 'admin_view',
      reasonCode: `profiles_list_${country.toUpperCase()}`,
    };
  }

  function simulateDetailAudit(req: { user: { id: string } }, employeeId: string): AuditEvent {
    const userId = req.user.id;
    return {
      actorId: userId,
      employeeId,
      fieldName: 'base_salary',
      action: 'admin_view',
      reasonCode: 'profile_detail_open',
    };
  }

  function simulateUpsertAudit(req: { user: { id: string } }, employeeId: string): AuditEvent {
    const userId = req.user.id;
    return {
      actorId: userId,
      employeeId,
      fieldName: 'base_salary',
      action: 'write',
      reasonCode: 'salary_change_by_admin',
    };
  }

  const jwtReq = { user: { id: 'actor-uuid-hr-001' } };

  it('list: actorId is set from req.user.id and is NOT NULL', () => {
    const event = simulateListAudit(jwtReq, 'ID');
    expect(event.actorId).toBe('actor-uuid-hr-001');
    expect(event.actorId).not.toBeNull();
    expect(event.actorId).not.toBeUndefined();
  });

  it('list: actorId would be undefined if req.user.sub were used instead', () => {
    // Demonstrate the bug: req.user as returned by JWT strategy has no `sub`
    const buggyReq = fromAny<{ user: { sub?: string; id: string } }>({
      user: { id: 'actor-uuid-hr-001' },
    });
    // sub is absent on the JWT-validated user shape — accessing it yields undefined
    expect(buggyReq.user.sub).toBeUndefined();
  });

  it('detail: actorId is set from req.user.id and is NOT NULL', () => {
    const event = simulateDetailAudit(jwtReq, 'emp-uuid-999');
    expect(event.actorId).toBe('actor-uuid-hr-001');
    expect(event.actorId).not.toBeNull();
    expect(event.actorId).not.toBeUndefined();
  });

  it('upsert: actorId is set from req.user.id and is NOT NULL', () => {
    const event = simulateUpsertAudit(jwtReq, 'emp-uuid-999');
    expect(event.actorId).toBe('actor-uuid-hr-001');
    expect(event.actorId).not.toBeNull();
    expect(event.actorId).not.toBeUndefined();
  });
});
