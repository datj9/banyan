// Tests for SalaryAuditService + a PayrollRunner audit integration test.

import { describe, it, expect, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import { fromAny } from '@total-typescript/shoehorn';
import { SalaryAuditService, WILDCARD_UUID, type SalaryAuditEvent } from '@/payroll/audit.service';
import { PayrollRunner } from '@/payroll/payroll.runner';
import { encryptSalary } from '@/payroll/encryption.helper';
import { LocalCryptoProvider } from '@/crypto/local-crypto.provider';
import type { Db } from '@/db/db.module';

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Build a minimal SalaryAuditService with a mock DB. */
function makeService(insertFn: (...args: unknown[]) => unknown = vi.fn(() => Promise.resolve())) {
  const mockDb = fromAny<Db>({
    insert: vi.fn(() => ({
      values: insertFn,
    })),
    select: vi.fn(),
  });

  return { service: new SalaryAuditService(mockDb), mockDb, insertFn };
}

// ─── record() happy path ───────────────────────────────────────────────────

describe('SalaryAuditService.record — happy path', () => {
  it('inserts a row with mapped fields', async () => {
    const captured: unknown[] = [];
    const { service } = makeService(
      vi.fn((values) => {
        captured.push(values);
        return Promise.resolve();
      }),
    );

    const event: SalaryAuditEvent = {
      actorId: 'actor-uuid-1',
      employeeId: 'emp-uuid-1',
      fieldName: 'base_salary',
      action: 'read',
      reasonCode: 'payroll_calc_run-1',
      ip: '10.0.0.1',
      sessionId: 'sess-abc',
      mfaAgeSec: 120,
    };

    await service.record(event);

    expect(captured).toHaveLength(1);
    const row = captured[0] as Record<string, unknown>;
    expect(row.actorId).toBe('actor-uuid-1');
    expect(row.employeeId).toBe('emp-uuid-1');
    expect(row.action).toBe('read');
    expect(row.reasonCode).toBe('payroll_calc_run-1');
    expect(row.ip).toBe('10.0.0.1');
    expect(row.mfaAgeSec).toBe(120);
  });
});

// ─── record() maps '*' to WILDCARD_UUID ──────────────────────────────────────

describe('SalaryAuditService.record — wildcard employeeId', () => {
  it('stores WILDCARD_UUID when employeeId is "*"', async () => {
    const captured: unknown[] = [];
    const { service } = makeService(
      vi.fn((values) => {
        captured.push(values);
        return Promise.resolve();
      }),
    );

    await service.record({
      actorId: 'actor-1',
      employeeId: '*',
      fieldName: 'pay_run',
      action: 'pay_run_calculate',
      reasonCode: 'bulk_run-1',
    });

    const row = captured[0] as Record<string, unknown>;
    expect(row.employeeId).toBe(WILDCARD_UUID);
  });
});

// ─── record() is FAIL-CLOSED (HR-42): DB failure must propagate ──────────────

describe('SalaryAuditService.record — fail-closed on DB failure', () => {
  it('THROWS when the DB insert throws (so the caller aborts the read)', async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { service } = makeService(vi.fn(() => Promise.reject(new Error('db down'))));

    await expect(
      service.record({
        actorId: 'a',
        employeeId: 'e',
        fieldName: 'base_salary',
        action: 'read',
        reasonCode: 'test',
      }),
    ).rejects.toThrow('db down');
  });

  it('logs an error before re-throwing when the DB insert fails', async () => {
    const errSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { service } = makeService(vi.fn(() => Promise.reject(new Error('conn reset'))));

    await expect(
      service.record({
        actorId: 'a',
        employeeId: 'e',
        fieldName: 'f',
        action: 'read',
        reasonCode: 'r',
      }),
    ).rejects.toThrow('conn reset');

    expect(errSpy).toHaveBeenCalledWith(
      'sensitive access audit write failed — failing closed',
      expect.any(Error),
    );
  });

  it('records category + viewerIsSelf for a self-service read', async () => {
    const captured: unknown[] = [];
    const { service } = makeService(
      vi.fn((values) => {
        captured.push(values);
        return Promise.resolve();
      }),
    );

    await service.record({
      actorId: 'emp-1',
      employeeId: 'emp-1',
      fieldName: 'payslip',
      category: 'payslip_totals',
      action: 'read',
      reasonCode: 'my_payslip',
      viewerIsSelf: true,
    });

    const row = captured[0] as Record<string, unknown>;
    expect(row.category).toBe('payslip_totals');
    expect(row.viewerIsSelf).toBe(true);
  });
});

// ─── record() optional fields default to null ─────────────────────────────

describe('SalaryAuditService.record — mfaAgeSec optional', () => {
  it('stores null for ip, sessionId, mfaAgeSec when not provided', async () => {
    const captured: unknown[] = [];
    const { service } = makeService(
      vi.fn((values) => {
        captured.push(values);
        return Promise.resolve();
      }),
    );

    await service.record({
      actorId: 'a',
      employeeId: 'e',
      fieldName: 'f',
      action: 'write',
      reasonCode: 'r',
    });

    const row = captured[0] as Record<string, unknown>;
    expect(row.ip).toBeNull();
    expect(row.sessionId).toBeNull();
    expect(row.mfaAgeSec).toBeNull();
  });
});

// ─── list() filters ────────────────────────────────────────────────────────

describe('SalaryAuditService.list — filters applied', () => {
  function makeListService(rows: unknown[]) {
    const builder: Record<string, unknown> = {};
    builder.from = () => builder;
    builder.leftJoin = () => builder;
    builder.innerJoin = () => builder;
    builder.orderBy = () => builder;
    builder.where = () => builder;
    builder.limit = () => Promise.resolve(rows);
    builder.then = (resolve: (v: unknown[]) => void) => resolve(rows);

    const mockDb = fromAny<Db>({
      select: vi.fn(() => builder),
    });

    return new SalaryAuditService(mockDb);
  }

  it('returns rows with WILDCARD_UUID translated to "*"', async () => {
    const fakeRow = {
      id: 'row-1',
      actorId: 'a',
      employeeId: WILDCARD_UUID,
      fieldName: 'pay_run',
      action: 'pay_run_calculate',
      reasonCode: 'bulk_run-1',
      ip: null,
      sessionId: null,
      mfaAgeSec: null,
      at: new Date(),
    };
    const svc = makeListService([fakeRow]);
    const rows = await svc.list({});
    expect(rows[0]!.employeeId).toBe('*');
  });

  it('returns empty array when no rows match', async () => {
    const svc = makeListService([]);
    const rows = await svc.list({ employeeId: 'emp-999' });
    expect(rows).toHaveLength(0);
  });

  it('passes action filter to query builder', async () => {
    const svc = makeListService([]);
    // Should not throw even with a filter — just exercises the branch.
    await expect(svc.list({ action: 'admin_view' })).resolves.toEqual([]);
  });

  it('passes date range to query builder', async () => {
    const svc = makeListService([]);
    const from = new Date('2024-01-01');
    const to = new Date('2024-12-31');
    await expect(svc.list({ from, to })).resolves.toEqual([]);
  });
});

// ─── PayrollRunner.calculate — audit integration ───────────────────────────

describe('PayrollRunner.calculate — audit integration', () => {
  it('logs 1 pay_run_calculate + 3 read events when 3 employees have profiles', async () => {
    const recorded: SalaryAuditEvent[] = [];
    const auditMock = fromAny<SalaryAuditService>({
      record: vi.fn(async (e: SalaryAuditEvent) => {
        recorded.push(e);
      }),
    });

    // Encrypt 3 salaries with the real helper (uses dev key).
    const { ciphertext: s1, keyId: k1 } = encryptSalary(10_000_000);
    const { ciphertext: s2, keyId: k2 } = encryptSalary(20_000_000);
    const { ciphertext: s3, keyId: k3 } = encryptSalary(15_000_000);

    // Minimal component: just echo base_salary as an earning.
    const comp = {
      id: 'c1',
      countryCode: 'ID',
      code: 'basic',
      name: 'Basic',
      kind: 'earning',
      formula: { op: 'employee_field', name: 'base_salary' },
      displayOrder: 0,
      active: true,
    };

    const empRows = [
      {
        id: 'emp-1',
        fullName: 'Alice',
        baseSalaryEncrypted: s1,
        keyId: k1,
        ptkpStatus: 'TK/0',
        dependents: 0,
        regionCode: '',
      },
      {
        id: 'emp-2',
        fullName: 'Bob',
        baseSalaryEncrypted: s2,
        keyId: k2,
        ptkpStatus: 'TK/0',
        dependents: 0,
        regionCode: '',
      },
      {
        id: 'emp-3',
        fullName: 'Cathy',
        baseSalaryEncrypted: s3,
        keyId: k3,
        ptkpStatus: 'TK/0',
        dependents: 0,
        regionCode: '',
      },
    ];

    // Call counter to return different data per query.
    let selectIdx = 0;
    const selectResults = [
      // 0: payRuns select
      [
        {
          id: 'run-1',
          status: 'draft',
          countryCode: 'ID',
          period: '2024-03',
          startDate: '2024-03-01',
          endDate: '2024-03-31',
          createdBy: 'actor-1',
          createdAt: new Date(),
          calculatedAt: null,
          releasedAt: null,
          postedAt: null,
          releasedBy: null,
          totals: null,
        },
      ],
      // 1: countries (currency)
      [{ currency: 'IDR' }],
      // 2: loadConstants → empty
      [],
      // 3: loadBrackets → empty
      [],
      // 4: loadComponents → one component
      [comp],
      // 5: payRunEmployeeInputs → empty (no working-days overrides)
      [],
      // 6: payRunAdjustments → empty (no adjustments)
      [],
      // 7: employees leftJoin → 3 rows
      empRows,
    ];

    const makeBuilder = (idx: number) => {
      const rows = selectResults[idx] ?? [];
      const b: Record<string, unknown> = {
        from: () => b,
        where: () => b,
        limit: () => Promise.resolve(rows),
        orderBy: () => b,
        leftJoin: () => b,
        innerJoin: () => b,
        then: (resolve: (v: unknown[]) => void) => resolve(rows),
      };
      return b;
    };

    // Mock transaction: calls callback with a minimal tx mock.
    let slipIdCounter = 0;
    const txMock = {
      delete: () => ({ where: () => Promise.resolve() }),
      insert: () => ({
        values: () => ({
          returning: () => Promise.resolve([{ id: `slip-${++slipIdCounter}` }]),
        }),
      }),
      update: () => ({ set: () => ({ where: () => Promise.resolve() }) }),
    };

    const mockDb = fromAny<Db>({
      select: vi.fn(() => makeBuilder(selectIdx++)),
      transaction: vi.fn(async (fn: (tx: typeof txMock) => Promise<void>) => fn(txMock)),
    });

    const runner = new PayrollRunner(mockDb, new LocalCryptoProvider(), auditMock);
    await runner.calculate('run-1', 'actor-1');

    const bulkEvents = recorded.filter((e) => e.action === 'pay_run_calculate');
    const readEvents = recorded.filter((e) => e.action === 'read');

    expect(bulkEvents).toHaveLength(1);
    expect(bulkEvents[0]!.employeeId).toBe('*');
    expect(bulkEvents[0]!.reasonCode).toBe('bulk_run-1');

    expect(readEvents).toHaveLength(3);
    expect(readEvents.map((e) => e.employeeId)).toEqual(['emp-1', 'emp-2', 'emp-3']);
    expect(readEvents.every((e) => e.action === 'read')).toBe(true);
    expect(readEvents.every((e) => e.reasonCode === 'payroll_calc_run-1')).toBe(true);
  });
});
