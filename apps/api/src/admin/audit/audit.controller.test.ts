import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fromAny } from '@total-typescript/shoehorn';
import {
  AuditController,
  parseAuditUuid,
  parseAuditDate,
  parseAuditLimit,
  parseAuditStatus,
} from '@/admin/audit/audit.controller';
import { StructuredHttpException } from '@/common/errors/structured-http.exception';
import type { SalaryAuditService } from '@/payroll/audit.service';
import type { LeaveAuditService } from '@/hr/leave-audit.service';
import type { OutboundAuditService } from '@/llm/outbound-audit.service';

const VALID_UUID = '11111111-2222-3333-4444-555555555555';

// ── Pure validators (HR-42 M1): the boundary that turns malformed query params
// into a clean 400 instead of a 500 (Invalid Date .toISOString / uuid cast). ──
describe('audit query validators', () => {
  describe('parseAuditUuid', () => {
    it('returns the value for a valid UUID', () => {
      expect(parseAuditUuid(VALID_UUID, 'actor')).toBe(VALID_UUID);
    });
    it('returns undefined for absent/empty input', () => {
      expect(parseAuditUuid(undefined, 'actor')).toBeUndefined();
      expect(parseAuditUuid('', 'actor')).toBeUndefined();
    });
    it.each(['not-a-uuid', "1'", '11111111-2222-3333-4444', '11111111222233334444555555555555'])(
      'rejects %s with a 400',
      (bad) => {
        expect(() => parseAuditUuid(bad, 'actor')).toThrow(StructuredHttpException);
      },
    );
  });

  describe('parseAuditDate', () => {
    it('parses a valid ISO date to a Date', () => {
      expect(parseAuditDate('2026-01-01', 'from')).toBeInstanceOf(Date);
    });
    it('returns undefined for absent/empty input', () => {
      expect(parseAuditDate(undefined, 'from')).toBeUndefined();
      expect(parseAuditDate('', 'from')).toBeUndefined();
    });
    it.each(['notadate', 'garbage', '2026-13-99'])('rejects %s with a 400', (bad) => {
      expect(() => parseAuditDate(bad, 'from')).toThrow(StructuredHttpException);
    });
  });

  describe('parseAuditLimit', () => {
    it('defaults to 100 when absent/empty', () => {
      expect(parseAuditLimit(undefined)).toBe(100);
      expect(parseAuditLimit('')).toBe(100);
    });
    it('accepts integers within 1..1000 (incl. boundaries)', () => {
      expect(parseAuditLimit('1')).toBe(1);
      expect(parseAuditLimit('50')).toBe(50);
      expect(parseAuditLimit('1000')).toBe(1000);
    });
    it.each(['abc', '0', '99999', '1.5', '-5'])('rejects %s with a 400', (bad) => {
      expect(() => parseAuditLimit(bad)).toThrow(StructuredHttpException);
    });
  });

  describe('parseAuditStatus', () => {
    it('returns undefined for absent/empty input', () => {
      expect(parseAuditStatus(undefined)).toBeUndefined();
      expect(parseAuditStatus('')).toBeUndefined();
    });
    it.each(['success', 'error'])('accepts the known status %s', (good) => {
      expect(parseAuditStatus(good)).toBe(good);
    });
    it.each(['pending', 'SUCCESS', 'garbage', "1'"])('rejects %s with a 400', (bad) => {
      expect(() => parseAuditStatus(bad)).toThrow(StructuredHttpException);
    });
  });

  describe('parseAuditDate upper bound', () => {
    it('snaps a date-only upper bound to end-of-day UTC', () => {
      const parsed = parseAuditDate('2026-06-01', 'to', 'upper');
      expect(parsed?.toISOString()).toBe('2026-06-01T23:59:59.999Z');
    });
    it('leaves a date-only lower bound at midnight UTC', () => {
      const parsed = parseAuditDate('2026-06-01', 'from', 'lower');
      expect(parsed?.toISOString()).toBe('2026-06-01T00:00:00.000Z');
    });
    it('honours a full timestamp on an upper bound as-is', () => {
      const parsed = parseAuditDate('2026-06-01T08:30:00.000Z', 'to', 'upper');
      expect(parsed?.toISOString()).toBe('2026-06-01T08:30:00.000Z');
    });
  });

  it('surfaces VALIDATION_FAILED code + field on rejection', () => {
    try {
      parseAuditDate('nope', 'from');
      throw new Error('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(StructuredHttpException);
      const body = (error as StructuredHttpException).getResponse() as Record<string, unknown>;
      expect(body.statusCode).toBe(400);
      expect(body.code).toBe('VALIDATION_FAILED');
      expect(body.field).toBe('from');
    }
  });
});

// ── Controller wiring: confirm the validators actually guard the endpoints. ───
describe('AuditController endpoints', () => {
  let salaryList: ReturnType<typeof vi.fn>;
  let controller: AuditController;

  beforeEach(() => {
    salaryList = vi.fn(async () => []);
    controller = new AuditController(
      fromAny<SalaryAuditService>({ list: salaryList }),
      fromAny<LeaveAuditService>({ list: vi.fn(async () => []) }),
      fromAny<OutboundAuditService>({ list: vi.fn(async () => []) }),
    );
  });

  it('rejects a malformed date before hitting the data layer', async () => {
    await expect(
      controller.listSalaryAudit(undefined, undefined, undefined, 'notadate'),
    ).rejects.toBeInstanceOf(StructuredHttpException);
    expect(salaryList).not.toHaveBeenCalled();
  });

  it('forwards parsed filters to the service for valid input', async () => {
    await controller.listSalaryAudit(
      VALID_UUID,
      undefined,
      'read',
      '2026-01-01',
      '2026-12-31',
      '50',
    );
    expect(salaryList).toHaveBeenCalledTimes(1);
    const filters = salaryList.mock.calls[0]![0] as Record<string, unknown>;
    expect(filters.actorId).toBe(VALID_UUID);
    expect(filters.from).toBeInstanceOf(Date);
    expect(filters.to).toBeInstanceOf(Date);
    expect(filters.limit).toBe(50);
  });

  it('defaults limit to 100 when omitted', async () => {
    await controller.listSalaryAudit();
    expect((salaryList.mock.calls[0]![0] as Record<string, unknown>).limit).toBe(100);
  });

  it('rejects a bad outbound status before hitting the data layer', async () => {
    const outboundList = vi.fn(async () => []);
    const outboundController = new AuditController(
      fromAny<SalaryAuditService>({ list: vi.fn(async () => []) }),
      fromAny<LeaveAuditService>({ list: vi.fn(async () => []) }),
      fromAny<OutboundAuditService>({ list: outboundList }),
    );
    await expect(
      outboundController.listOutboundAudit(undefined, undefined, undefined, 'garbage'),
    ).rejects.toBeInstanceOf(StructuredHttpException);
    expect(outboundList).not.toHaveBeenCalled();
  });

  it('forwards a valid outbound status to the service', async () => {
    const outboundList = vi.fn(async () => []);
    const outboundController = new AuditController(
      fromAny<SalaryAuditService>({ list: vi.fn(async () => []) }),
      fromAny<LeaveAuditService>({ list: vi.fn(async () => []) }),
      fromAny<OutboundAuditService>({ list: outboundList }),
    );
    await outboundController.listOutboundAudit(undefined, undefined, undefined, 'error');
    expect((outboundList.mock.calls[0]![0] as Record<string, unknown>).status).toBe('error');
  });
});
