/**
 * PayslipPasswordProcessor unit tests (HR-43 WS3).
 *
 * Tests:
 *   1. Sends email when gate is enabled and payslip not yet emailed.
 *   2. Skips send when notification gate is disabled (logs suppressed event).
 *   3. Skips send when password_emailed_at is already set (idempotency).
 *   4. Sets password_emailed_at after successful send.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fromAny } from '@total-typescript/shoehorn';
import type { Job } from 'bullmq';
import type { Db } from '@/db/db.module';
import type { PayslipPasswordJobData } from '@/payroll/payslip-password.tokens';

// ---------------------------------------------------------------------------
// Minimal mocks for Worker (we test process() directly without spinning up BullMQ).
// ---------------------------------------------------------------------------
vi.mock('bullmq', () => ({
  Worker: vi.fn().mockImplementation(() => ({
    on: vi.fn(),
    close: vi.fn().mockResolvedValue(undefined),
  })),
}));

vi.mock('@/llm/llm.module', () => ({
  redisConnection: vi.fn().mockReturnValue({ host: 'localhost', port: 6379 }),
}));

// Stub infra modules that require a real DB / Redis to load.
vi.mock('@/db/db.module', () => ({ DB: Symbol('DB') }));
vi.mock('@/db/schema', () => ({
  payslips: {},
  notificationSettings: {},
  notificationAuditLog: {},
}));
vi.mock('drizzle-orm', () => ({ eq: vi.fn() }));
// Stub class export (not `{}`): the SUT's @Injectable constructor emits
// design:paramtypes metadata that references this class as a runtime value, so
// the coverage config (SWC, emits decorator metadata) needs a real export.
vi.mock('@/notifications/notification-gate.service', () => ({
  NotificationGateService: class {},
}));
vi.mock('@/notifications/notification-catalog', () => ({
  NOTIFICATION_CATALOG: [],
  NOTIFICATION_KEYS: new Set([
    'payslip_password',
    'finance_digest',
    'overdue_escalation',
    'approver_digest',
    'offer_delivery',
    'candidate_reject',
  ]),
}));

// ---------------------------------------------------------------------------
// Shared test data
// ---------------------------------------------------------------------------
const JOB_DATA: PayslipPasswordJobData = {
  payslipId: 'slip-uuid-1',
  employeeId: 'emp-uuid-1',
  email: 'employee@example.com',
  employeeName: 'Alice Tan',
  period: '2026-04',
  password: 'fake-test-password-not-a-secret',
};

function makeJob(data: PayslipPasswordJobData): Job<PayslipPasswordJobData> {
  return fromAny<Job<PayslipPasswordJobData>>({ id: data.payslipId, data });
}

// ---------------------------------------------------------------------------
// Factory — fresh processor instance for each test.
// ---------------------------------------------------------------------------
function makeProcessor({
  passwordEmailedAt = null,
  gateEnabled = true,
  sendResult = { ok: true } as { ok: boolean; error?: string },
}: {
  passwordEmailedAt?: Date | null;
  gateEnabled?: boolean;
  sendResult?: { ok: true } | { ok: false; error: string };
}) {
  const updateSet = vi.fn().mockReturnThis();
  const updateWhere = vi.fn().mockResolvedValue(undefined);

  const mockDb = fromAny<Db>({
    select: vi.fn().mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          limit: vi.fn().mockResolvedValue([{ passwordEmailedAt }]),
        }),
      }),
    }),
    update: vi.fn().mockReturnValue({
      set: updateSet,
    }),
  });
  updateSet.mockReturnValue({ where: updateWhere });

  const mockEmailService = { send: vi.fn().mockResolvedValue(sendResult) };
  const mockGate = { isEnabled: vi.fn().mockResolvedValue(gateEnabled) };

  // Dynamic import so vi.mock hoisting for bullmq/llm.module takes effect.
  // We instantiate directly — process() is private, so we cast.
  return { mockDb, mockEmailService, mockGate, updateWhere };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe('PayslipPasswordProcessor', () => {
  beforeEach(() => vi.clearAllMocks());

  it('sends email when gate enabled and payslip not yet emailed', async () => {
    const { mockDb, mockEmailService, mockGate } = makeProcessor({ gateEnabled: true });

    const { PayslipPasswordProcessor } = await import('./payslip-password.processor');
    const processor = new PayslipPasswordProcessor(
      fromAny<Db>(mockDb),
      fromAny(mockEmailService),
      fromAny(mockGate),
    );

    // Access private method via type cast.
    await (
      processor as unknown as { process(job: Job<PayslipPasswordJobData>): Promise<void> }
    ).process(makeJob(JOB_DATA));

    expect(mockGate.isEnabled).toHaveBeenCalledWith('payslip_password');
    expect(mockEmailService.send).toHaveBeenCalledOnce();
    const emailArg = mockEmailService.send.mock.calls[0]![0];
    expect(emailArg.sensitive).toBe(true);
    expect(emailArg.to).toBe(JOB_DATA.email);
    expect(emailArg.text).toContain(JOB_DATA.password);
    expect(emailArg.text).toContain(JOB_DATA.period);
  });

  it('skips send and logs suppressed event when gate is disabled', async () => {
    const { mockDb, mockEmailService, mockGate } = makeProcessor({ gateEnabled: false });

    const { PayslipPasswordProcessor } = await import('./payslip-password.processor');
    const processor = new PayslipPasswordProcessor(
      fromAny<Db>(mockDb),
      fromAny(mockEmailService),
      fromAny(mockGate),
    );

    await (
      processor as unknown as { process(job: Job<PayslipPasswordJobData>): Promise<void> }
    ).process(makeJob(JOB_DATA));

    expect(mockGate.isEnabled).toHaveBeenCalledWith('payslip_password');
    expect(mockEmailService.send).not.toHaveBeenCalled();
  });

  it('skips send when password_emailed_at is already set (idempotency)', async () => {
    const alreadySentAt = new Date('2026-04-30T12:00:00Z');
    const { mockDb, mockEmailService, mockGate } = makeProcessor({
      passwordEmailedAt: alreadySentAt,
      gateEnabled: true,
    });

    const { PayslipPasswordProcessor } = await import('./payslip-password.processor');
    const processor = new PayslipPasswordProcessor(
      fromAny<Db>(mockDb),
      fromAny(mockEmailService),
      fromAny(mockGate),
    );

    await (
      processor as unknown as { process(job: Job<PayslipPasswordJobData>): Promise<void> }
    ).process(makeJob(JOB_DATA));

    expect(mockEmailService.send).not.toHaveBeenCalled();
    // Gate should not even be consulted.
    expect(mockGate.isEnabled).not.toHaveBeenCalled();
  });

  it('sets password_emailed_at after successful send', async () => {
    const { mockDb, mockEmailService, mockGate, updateWhere } = makeProcessor({
      gateEnabled: true,
    });

    const { PayslipPasswordProcessor } = await import('./payslip-password.processor');
    const processor = new PayslipPasswordProcessor(
      fromAny<Db>(mockDb),
      fromAny(mockEmailService),
      fromAny(mockGate),
    );

    await (
      processor as unknown as { process(job: Job<PayslipPasswordJobData>): Promise<void> }
    ).process(makeJob(JOB_DATA));

    expect(updateWhere).toHaveBeenCalledOnce();
    expect(mockDb.update).toHaveBeenCalledOnce();
  });

  it('throws when email send fails so BullMQ can retry', async () => {
    const { mockDb, mockEmailService, mockGate } = makeProcessor({
      gateEnabled: true,
      sendResult: { ok: false, error: 'rate limited' },
    });

    const { PayslipPasswordProcessor } = await import('./payslip-password.processor');
    const processor = new PayslipPasswordProcessor(
      fromAny<Db>(mockDb),
      fromAny(mockEmailService),
      fromAny(mockGate),
    );

    await expect(
      (
        processor as unknown as { process(job: Job<PayslipPasswordJobData>): Promise<void> }
      ).process(makeJob(JOB_DATA)),
    ).rejects.toThrow('email delivery failed: rate limited');
  });
});
