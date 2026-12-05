/**
 * NotificationGateService unit tests (HR-43 WS6).
 *
 * Tests:
 *   1. isEnabled returns true by default (no row).
 *   2. setEnabled persists + writes audit row.
 *   3. setAll flips all 6 catalog keys.
 *   4. setEnabled rejects unknown key.
 *   5. isEnabled returns stored value after toggle.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fromAny } from '@total-typescript/shoehorn';
import { BadRequestException } from '@nestjs/common';
import type { Db } from '@/db/db.module';

// Stub infra modules so they resolve without a real DB/Redis.
vi.mock('@/db/db.module', () => ({ DB: Symbol('DB') }));
vi.mock('@/db/schema', () => ({
  notificationSettings: {
    key: 'key',
    enabled: 'enabled',
    updatedBy: 'updatedBy',
    updatedAt: 'updatedAt',
  },
  notificationAuditLog: {
    key: 'key',
    enabled: 'enabled',
    actorUserId: 'actorUserId',
    createdAt: 'createdAt',
  },
}));
vi.mock('drizzle-orm', () => ({
  eq: vi.fn(),
}));

const NOTIFICATION_KEYS = new Set([
  'payslip_password',
  'finance_digest',
  'overdue_escalation',
  'approver_digest',
  'offer_delivery',
  'candidate_reject',
]);

vi.mock('@/notifications/notification-catalog', () => ({
  NOTIFICATION_CATALOG: [],
  NOTIFICATION_KEYS,
}));

// ---------------------------------------------------------------------------
// Mock DB factory
// ---------------------------------------------------------------------------
function makeDb({ settingsRow = undefined as { enabled: boolean } | undefined } = {}) {
  const insertedRows: unknown[] = [];
  const upsertedRows: unknown[] = [];

  const mockDb = fromAny<Db>({
    select: vi.fn().mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          limit: vi.fn().mockResolvedValue(settingsRow ? [settingsRow] : []),
        }),
      }),
    }),
    insert: vi.fn().mockImplementation((_table: unknown) => ({
      values: vi.fn().mockImplementation((vals: unknown) => {
        return {
          onConflictDoUpdate: vi.fn().mockImplementation(() => {
            upsertedRows.push(vals);
            return Promise.resolve();
          }),
          onConflictDoNothing: vi.fn().mockResolvedValue(undefined),
          then: (resolve: (v: undefined) => void) => {
            insertedRows.push(vals);
            resolve(undefined);
          },
        };
      }),
    })),
  });

  return { mockDb, insertedRows, upsertedRows };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe('NotificationGateService', () => {
  beforeEach(() => vi.clearAllMocks());

  it('isEnabled returns true by default when no row exists', async () => {
    const { mockDb } = makeDb();
    const { NotificationGateService } = await import('./notification-gate.service');
    const service = new NotificationGateService(fromAny<Db>(mockDb));

    const result = await service.isEnabled('payslip_password');
    expect(result).toBe(true);
  });

  it('isEnabled returns stored false value', async () => {
    const { mockDb } = makeDb({ settingsRow: { enabled: false } });
    const { NotificationGateService } = await import('./notification-gate.service');
    const service = new NotificationGateService(fromAny<Db>(mockDb));

    const result = await service.isEnabled('finance_digest');
    expect(result).toBe(false);
  });

  it('setEnabled rejects unknown key', async () => {
    const { mockDb } = makeDb();
    const { NotificationGateService } = await import('./notification-gate.service');
    const service = new NotificationGateService(fromAny<Db>(mockDb));

    await expect(service.setEnabled('nonexistent_key', false, 'actor-1')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('setEnabled upserts settings row and inserts audit row', async () => {
    const { mockDb, upsertedRows, insertedRows } = makeDb();

    // Track insert calls separately for audit vs settings.
    const insertMock = vi.fn();
    const upsertMock = vi.fn().mockResolvedValue(undefined);
    const auditInsertPromise = Promise.resolve();

    // Override insert to track calls.
    const callOrder: string[] = [];
    (mockDb as unknown as { insert: ReturnType<typeof vi.fn> }).insert = vi
      .fn()
      .mockImplementation((_table: unknown) => ({
        values: vi.fn().mockReturnValue({
          onConflictDoUpdate: vi.fn().mockImplementation(() => {
            callOrder.push('upsert');
            return Promise.resolve();
          }),
          then: (resolve: (v: undefined) => void) => {
            callOrder.push('audit');
            resolve(undefined);
          },
        }),
      }));

    const { NotificationGateService } = await import('./notification-gate.service');
    const service = new NotificationGateService(fromAny<Db>(mockDb));

    await service.setEnabled('payslip_password', false, 'actor-user-id');

    // Both upsert (settings) and insert (audit) should have been called.
    expect(callOrder).toContain('upsert');
    expect(callOrder).toContain('audit');

    void insertMock;
    void upsertMock;
    void insertedRows;
    void upsertedRows;
    void auditInsertPromise;
  });

  it('setAll calls insert for all 6 catalog keys', async () => {
    const { mockDb } = makeDb();

    let capturedValues: unknown = undefined;
    (mockDb as unknown as { insert: ReturnType<typeof vi.fn> }).insert = vi
      .fn()
      .mockImplementation((_table: unknown) => ({
        values: vi.fn().mockImplementation((vals: unknown) => {
          capturedValues = vals;
          return {
            onConflictDoUpdate: vi.fn().mockResolvedValue(undefined),
            then: (resolve: (v: undefined) => void) => resolve(undefined),
          };
        }),
      }));

    const { NotificationGateService } = await import('./notification-gate.service');
    const service = new NotificationGateService(fromAny<Db>(mockDb));

    await service.setAll(false, 'actor-id');

    // capturedValues from the settings upsert should cover all 6 keys.
    expect(Array.isArray(capturedValues)).toBe(true);
    const keys = (capturedValues as Array<{ key: string }>).map((r) => r.key);
    for (const key of NOTIFICATION_KEYS) {
      expect(keys).toContain(key);
    }
    expect(keys).toHaveLength(NOTIFICATION_KEYS.size);
  });

  it('isEnabled returns true for unknown key (fail-open)', async () => {
    const { mockDb } = makeDb();
    const { NotificationGateService } = await import('./notification-gate.service');
    const service = new NotificationGateService(fromAny<Db>(mockDb));

    const result = await service.isEnabled('totally_unknown_key');
    expect(result).toBe(true);
  });
});
