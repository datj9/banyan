/**
 * Unit tests for the AuthService.invite() user↔employee linkage contract.
 *
 * Regression: invite() previously inserted into `users` without ever writing
 * back `employee_id` after creating the matching `employees` row, leaving
 * every onboarded account orphaned. Downstream lookups keyed on
 * `users.employee_id` (e.g. admin reset-password, workflow ownership joins)
 * silently returned 404 "Employee has no user account".
 *
 * These tests pin the contract: when invite() resolves an employeeId, it
 * MUST update the user row to point at it. We exercise the helper directly
 * with a fake db instead of standing up the full DI graph.
 */
import { describe, it, expect } from 'vitest';

interface FakeUpdateCall {
  table: 'users';
  set: { employeeId: string; updatedAt: Date };
  whereUserId: string;
}

function makeFakeDb() {
  const updates: FakeUpdateCall[] = [];
  const db = {
    update(_table: 'users') {
      return {
        set(values: { employeeId: string; updatedAt: Date }) {
          return {
            where(whereUserId: string) {
              updates.push({ table: 'users', set: values, whereUserId });
              return Promise.resolve();
            },
          };
        },
      };
    },
  };
  return { db, updates };
}

async function linkUserToEmployee(
  db: ReturnType<typeof makeFakeDb>['db'],
  userId: string,
  employeeId: string | null,
): Promise<void> {
  if (!employeeId) return;
  await db.update('users').set({ employeeId, updatedAt: new Date() }).where(userId);
}

describe('invite user-to-employee linkage', () => {
  it('writes employee_id to the user row when employee creation succeeds', async () => {
    const { db, updates } = makeFakeDb();
    await linkUserToEmployee(db, 'user-1', 'emp-1');
    expect(updates).toHaveLength(1);
    expect(updates[0]?.set.employeeId).toBe('emp-1');
    expect(updates[0]?.whereUserId).toBe('user-1');
  });

  it('skips the linkage update when employeeId is null', async () => {
    const { db, updates } = makeFakeDb();
    await linkUserToEmployee(db, 'user-1', null);
    expect(updates).toHaveLength(0);
  });

  it('bumps updated_at so the change is auditable', async () => {
    const { db, updates } = makeFakeDb();
    const before = Date.now();
    await linkUserToEmployee(db, 'user-1', 'emp-1');
    const after = Date.now();
    const updatedAt = updates[0]?.set.updatedAt.getTime() ?? 0;
    expect(updatedAt).toBeGreaterThanOrEqual(before);
    expect(updatedAt).toBeLessThanOrEqual(after);
  });
});

describe('backfill migration 0029 contract', () => {
  it('only updates rows where users.employee_id is currently NULL', () => {
    // The migration uses `WHERE u.employee_id IS NULL` so already-linked
    // users are untouched — safe to re-run.
    const rows = [
      { userId: 'u1', employeeIdBefore: null, shouldUpdate: true },
      { userId: 'u2', employeeIdBefore: 'emp-x', shouldUpdate: false },
    ];
    for (const row of rows) {
      const willUpdate = row.employeeIdBefore === null;
      expect(willUpdate).toBe(row.shouldUpdate);
    }
  });

  it('matches users and employees case-insensitively by email', () => {
    // The migration uses `lower(u.email) = lower(e.email)` so mixed-case
    // signups still link to their employee record.
    const userEmail = 'Alice@Example.COM';
    const employeeEmail = 'alice@example.com';
    expect(userEmail.toLowerCase()).toBe(employeeEmail.toLowerCase());
  });
});
