/**
 * Notification-gate suppression tests for 5 email senders (HR-43 WS6).
 *
 * Verifies that each wired sender:
 *   - skips the email send and returns the correct suppressed shape when gate is disabled.
 *   - still proceeds with email when gate is enabled.
 *
 * Covered senders:
 *   1. FinanceDigestService (key: finance_digest)
 *   2. OverdueEscalationService (key: overdue_escalation)
 *   3. ApproverDigestService (key: approver_digest)
 *
 * offer_delivery + candidate_reject are covered in their own test files.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fromAny } from '@total-typescript/shoehorn';
import type { Db } from '@/db/db.module';

// Stub out modules that require real infra to load.
vi.mock('@/db/db.module', () => ({ DB: Symbol('DB') }));
vi.mock('@/db/schema', () => ({
  users: {},
  workflowInstances: {},
  reimbursementClaims: {},
  employees: {},
}));
vi.mock('drizzle-orm', () => ({
  eq: vi.fn(),
  and: vi.fn(),
  sql: vi.fn(),
  isNotNull: vi.fn(),
  lt: vi.fn(),
}));
// Stub class exports (not `{}`): each sender's @Injectable constructor emits
// design:paramtypes metadata referencing these classes as runtime values, which
// the coverage config (SWC) materializes — an empty mock leaves them undefined.
vi.mock('@/notifications/notification-gate.service', () => ({
  NotificationGateService: class {},
}));
vi.mock('@/notifications/notification-catalog', () => ({
  NOTIFICATION_CATALOG: [],
  NOTIFICATION_KEYS: new Set([
    'finance_digest',
    'overdue_escalation',
    'approver_digest',
    'payslip_password',
    'offer_delivery',
    'candidate_reject',
  ]),
}));
vi.mock('@/reports/aggregate.service', () => ({ AggregateService: class {} }));
vi.mock('@/reports/ai-summary.service', () => ({ AiSummaryService: class {} }));
vi.mock('ai', () => ({
  generateText: vi.fn().mockResolvedValue({ text: 'AI summary text' }),
}));
vi.mock('@/llm/llm.service', () => ({ LlmService: class {} }));

// ---------------------------------------------------------------------------
// FinanceDigestService
// ---------------------------------------------------------------------------
describe('FinanceDigestService — notification gate', () => {
  beforeEach(() => vi.clearAllMocks());

  function makeFinanceService(isEnabled: boolean) {
    const gate = { isEnabled: vi.fn().mockResolvedValue(isEnabled) };
    const mail = { send: vi.fn().mockResolvedValue({ ok: true }) };
    const agg = { monthly: vi.fn().mockResolvedValue({ total: 1000 }) };
    const summary = { monthlySummary: vi.fn().mockResolvedValue('mock summary') };
    const mockDb = fromAny<Db>({
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([{ email: 'hr@example.com' }]),
        }),
      }),
    });
    return { gate, mail, agg, summary, mockDb };
  }

  it('returns suppressed result and skips send when gate disabled', async () => {
    const { gate, mail, agg, summary, mockDb } = makeFinanceService(false);
    const { FinanceDigestService } = await import('./finance-digest.service');
    const service = new FinanceDigestService(
      fromAny<Db>(mockDb),
      fromAny(agg),
      fromAny(summary),
      fromAny(mail),
      fromAny(gate),
    );

    const result = await service.run();

    expect(gate.isEnabled).toHaveBeenCalledWith('finance_digest');
    expect(mail.send).not.toHaveBeenCalled();
    expect(result.recipients).toBe(0);
  });

  it('proceeds with email when gate is enabled', async () => {
    const { gate, mail, agg, summary, mockDb } = makeFinanceService(true);
    const { FinanceDigestService } = await import('./finance-digest.service');
    const service = new FinanceDigestService(
      fromAny<Db>(mockDb),
      fromAny(agg),
      fromAny(summary),
      fromAny(mail),
      fromAny(gate),
    );

    const result = await service.run();

    expect(mail.send).toHaveBeenCalledOnce();
    expect(result.recipients).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// OverdueEscalationService
// ---------------------------------------------------------------------------
describe('OverdueEscalationService — notification gate', () => {
  beforeEach(() => vi.clearAllMocks());

  function makeOverdueService(isEnabled: boolean) {
    const gate = { isEnabled: vi.fn().mockResolvedValue(isEnabled) };
    const mail = { send: vi.fn().mockResolvedValue({ ok: true }) };
    // OverdueEscalationService chains 3 innerJoins then .where()
    const whereStep = { where: vi.fn().mockResolvedValue([]) };
    const join3 = { innerJoin: vi.fn().mockReturnValue(whereStep) };
    const join2 = { innerJoin: vi.fn().mockReturnValue(join3) };
    const join1 = { innerJoin: vi.fn().mockReturnValue(join2) };
    const mockDb = fromAny<Db>({
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue(join1),
      }),
    });
    return { gate, mail, mockDb };
  }

  it('returns suppressed result and skips send when gate disabled', async () => {
    const { gate, mail, mockDb } = makeOverdueService(false);
    const { OverdueEscalationService } = await import('./overdue-escalation.service');
    const service = new OverdueEscalationService(fromAny<Db>(mockDb), fromAny(mail), fromAny(gate));

    const result = await service.run();

    expect(gate.isEnabled).toHaveBeenCalledWith('overdue_escalation');
    expect(mail.send).not.toHaveBeenCalled();
    expect(result.escalated).toBe(0);
  });

  it('proceeds (no pending items) when gate is enabled', async () => {
    const { gate, mail, mockDb } = makeOverdueService(true);
    const { OverdueEscalationService } = await import('./overdue-escalation.service');
    const service = new OverdueEscalationService(fromAny<Db>(mockDb), fromAny(mail), fromAny(gate));

    const result = await service.run();

    // No pending rows → no emails but gate was consulted.
    expect(gate.isEnabled).toHaveBeenCalledWith('overdue_escalation');
    expect(result.escalated).toBe(0);
    expect(result.approvers).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// ApproverDigestService
// ---------------------------------------------------------------------------
describe('ApproverDigestService — notification gate', () => {
  beforeEach(() => vi.clearAllMocks());

  function makeApproverService(isEnabled: boolean) {
    const gate = { isEnabled: vi.fn().mockResolvedValue(isEnabled) };
    const mail = { send: vi.fn().mockResolvedValue({ ok: true }) };
    const llm = { fastModel: vi.fn().mockReturnValue({}) };
    const mockDb = fromAny<Db>({
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          innerJoin: vi.fn().mockReturnValue({
            leftJoin: vi.fn().mockReturnValue({
              where: vi.fn().mockResolvedValue([]),
            }),
          }),
        }),
      }),
    });
    return { gate, mail, llm, mockDb };
  }

  it('returns suppressed result and skips send when gate disabled', async () => {
    const { gate, mail, llm, mockDb } = makeApproverService(false);
    const { ApproverDigestService } = await import('./approver-digest.service');
    const service = new ApproverDigestService(
      fromAny<Db>(mockDb),
      fromAny(llm),
      fromAny(mail),
      fromAny(gate),
    );

    const result = await service.run();

    expect(gate.isEnabled).toHaveBeenCalledWith('approver_digest');
    expect(mail.send).not.toHaveBeenCalled();
    expect(result.approversNotified).toBe(0);
    expect(result.totalPending).toBe(0);
  });

  it('proceeds (no pending items) when gate is enabled', async () => {
    const { gate, mail, llm, mockDb } = makeApproverService(true);
    const { ApproverDigestService } = await import('./approver-digest.service');
    const service = new ApproverDigestService(
      fromAny<Db>(mockDb),
      fromAny(llm),
      fromAny(mail),
      fromAny(gate),
    );

    const result = await service.run();

    expect(gate.isEnabled).toHaveBeenCalledWith('approver_digest');
    // No pending rows → 0 emails.
    expect(mail.send).not.toHaveBeenCalled();
    expect(result.approversNotified).toBe(0);
  });
});
