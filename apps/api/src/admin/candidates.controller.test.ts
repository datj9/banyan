import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import { fromAny } from '@total-typescript/shoehorn';
import { CandidatesController } from '@/admin/candidates.controller';
import {
  WILDCARD_UUID,
  type SalaryAuditService,
  type SalaryAuditEvent,
} from '@/payroll/audit.service';
import type { Db } from '@/db/db.module';

// The recruitment endpoints are gated behind an env feature flag; enable it for
// every test in this file and restore afterwards.
const PRIOR_FLAG = process.env.RECRUITMENT_LIFECYCLE_V2;
process.env.RECRUITMENT_LIFECYCLE_V2 = 'true';
afterAll(() => {
  if (PRIOR_FLAG === undefined) delete process.env.RECRUITMENT_LIFECYCLE_V2;
  else process.env.RECRUITMENT_LIFECYCLE_V2 = PRIOR_FLAG;
});

// A db.select() mock that returns each queued result set in order. Every chain
// method (from/where/orderBy/limit) is thenable, so the controller can await at
// whichever terminal it uses. list() does one select; detail() does three
// (candidate, files, latestSummary).
function makeDb(resultSets: unknown[][]) {
  const queue = [...resultSets];
  const select = vi.fn(() => {
    const rows = queue.shift() ?? [];
    const chain: Record<string, unknown> = {};
    for (const method of ['from', 'where', 'orderBy', 'limit']) chain[method] = () => chain;
    chain.then = (resolve: (value: unknown[]) => void) => resolve(rows);
    return chain;
  });
  return fromAny<Db>({ select });
}

function makeAudit() {
  const recorded: SalaryAuditEvent[] = [];
  const record = vi.fn(async (event: SalaryAuditEvent) => {
    recorded.push(event);
  });
  return { service: fromAny<SalaryAuditService>({ record }), recorded, record };
}

function makeReq(userId = 'actor-1') {
  return fromAny<Parameters<CandidatesController['list']>[0]>({
    user: { id: userId, email: 'a@b.test', role: 'hr' },
    ip: '10.0.0.1',
    headers: {},
  });
}

describe('CandidatesController — candidate_pii audit (HR-42)', () => {
  let audit: ReturnType<typeof makeAudit>;

  beforeEach(() => {
    audit = makeAudit();
  });

  it('records a wildcard candidate_pii read on list()', async () => {
    const controller = new CandidatesController(makeDb([[{ id: 'c1' }]]), audit.service);
    const result = await controller.list(makeReq());

    expect(result.candidates).toHaveLength(1);
    expect(audit.record).toHaveBeenCalledTimes(1);
    const event = audit.recorded[0]!;
    expect(event.category).toBe('candidate_pii');
    expect(event.action).toBe('read');
    expect(event.employeeId).toBe('*');
    expect(event.reasonCode).toBe('candidate_roster');
    expect(event.actorId).toBe('actor-1');
  });

  it('flags the stage filter in the reason code', async () => {
    const controller = new CandidatesController(makeDb([[]]), audit.service);
    await controller.list(makeReq(), 'interviewing');
    expect(audit.recorded[0]!.reasonCode).toBe('candidate_roster_interviewing');
  });

  it('records a per-candidate candidate_pii read on detail()', async () => {
    // detail() runs three selects: candidate, files, latestSummary.
    const controller = new CandidatesController(
      makeDb([[{ id: 'cand-9' }], [], []]),
      audit.service,
    );
    await controller.detail(makeReq(), 'cand-9');

    expect(audit.record).toHaveBeenCalledTimes(1);
    const event = audit.recorded[0]!;
    expect(event.category).toBe('candidate_pii');
    expect(event.employeeId).toBe('cand-9');
    expect(event.reasonCode).toBe('candidate_detail');
  });

  it('does NOT audit (nor return) a missing candidate', async () => {
    const controller = new CandidatesController(makeDb([[]]), audit.service);
    await expect(controller.detail(makeReq(), 'missing')).rejects.toThrow(/not found/i);
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('fail-closed: a failed audit write aborts the read (list)', async () => {
    const record = vi.fn(async () => {
      throw new Error('audit DB down');
    });
    const controller = new CandidatesController(
      makeDb([[{ id: 'c1' }]]),
      fromAny<SalaryAuditService>({ record }),
    );
    await expect(controller.list(makeReq())).rejects.toThrow('audit DB down');
  });

  it('keeps the wildcard sentinel contract stable', () => {
    // The audit service translates '*' to WILDCARD_UUID on insert; assert the
    // constant exists so the wildcard contract this controller relies on holds.
    expect(WILDCARD_UUID).toMatch(/^[0-9a-f-]{36}$/i);
  });
});
