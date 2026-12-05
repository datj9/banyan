/**
 * Unit tests for GET /travel/queue/awaiting-payment.
 *
 * listMine (GET /travel) only returns the caller's own trips, so finance — who
 * submits none — saw an empty list and had no way to reach Mark-as-Paid. The
 * queue surfaces trips awaiting settlement (status pending_settlement) across all
 * employees, gated to finance and system_admin. Mirrors the reimbursement queue.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import 'reflect-metadata';

const drizzleSpies = vi.hoisted(() => ({
  eqCalls: [] as Array<[unknown, unknown]>,
}));

vi.mock('drizzle-orm', async (importActual) => {
  const actual = await importActual<typeof import('drizzle-orm')>();
  return {
    ...actual,
    eq: (column: unknown, value: unknown) => {
      drizzleSpies.eqCalls.push([column, value]);
      return actual.eq(column as never, value as never);
    },
  };
});

import { ROLES_KEY, type AppRole } from '@/hr/roles.decorator';
import { TravelController } from '@/hr/travel.controller';
import { businessTravelRequests, employees } from '@/db/schema';
import type { Db } from '@/db/db.module';

function buildQueueDbMock(rows: unknown[]) {
  const orderBy = vi.fn().mockResolvedValue(rows);
  const where = vi.fn().mockReturnValue({ orderBy });
  const innerJoin = vi.fn().mockReturnValue({ where });
  const from = vi.fn().mockReturnValue({ innerJoin });
  const select = vi.fn().mockReturnValue({ from });
  return {
    db: { select } as unknown as Db,
    spies: { select, from, innerJoin, where, orderBy },
  };
}

function makeTravelController(db: Db): TravelController {
  return new TravelController(db, undefined as never, undefined as never, undefined as never);
}

describe('GET /travel/queue/awaiting-payment', () => {
  beforeEach(() => {
    drizzleSpies.eqCalls.length = 0;
  });

  it('queries business_travel_requests joined with employees and filters status = pending_settlement', async () => {
    const fakeRow = {
      id: 'trip-1',
      employeeId: 'emp-bob',
      destination: 'Hanoi',
      isInternational: false,
      startDate: '2026-06-04T00:00:00Z',
      endDate: '2026-06-07T00:00:00Z',
      kmEstimate: null,
      currency: 'IDR',
      payoutAmount: '3000000',
      payoutCurrency: 'IDR',
      status: 'pending_settlement',
      submittedAt: '2026-05-30T08:00:00Z',
      employeeName: 'Bob Example',
      employeeCode: 'RKS-B3C4',
    };
    const { db, spies } = buildQueueDbMock([fakeRow]);
    const controller = makeTravelController(db);

    const result = await controller.awaitingPayment();

    expect(result).toEqual({ trips: [fakeRow] });
    expect(spies.from).toHaveBeenCalledWith(businessTravelRequests);
    expect(spies.innerJoin).toHaveBeenCalledWith(employees, expect.anything());
    expect(spies.where).toHaveBeenCalledTimes(1);
    expect(spies.orderBy).toHaveBeenCalledTimes(1);

    const statusFilter = drizzleSpies.eqCalls.find(
      ([column, value]) =>
        column === businessTravelRequests.status && value === 'pending_settlement',
    );
    expect(statusFilter).toBeDefined();
  });

  it('selects the submitter name and code for display', async () => {
    const { db, spies } = buildQueueDbMock([]);
    const controller = makeTravelController(db);
    await controller.awaitingPayment();

    const projection = spies.select.mock.calls[0][0] as Record<string, unknown>;
    expect(projection.employeeName).toBe(employees.fullName);
    expect(projection.employeeCode).toBe(employees.employeeCode);
    expect(projection.id).toBe(businessTravelRequests.id);
    expect(projection.status).toBe(businessTravelRequests.status);
  });

  it('returns an empty trips list when no rows match', async () => {
    const { db } = buildQueueDbMock([]);
    const controller = makeTravelController(db);
    expect(await controller.awaitingPayment()).toEqual({ trips: [] });
  });

  it('@Roles metadata restricts the endpoint to finance and system_admin', () => {
    const roles = Reflect.getMetadata(
      ROLES_KEY,
      TravelController.prototype.awaitingPayment,
    ) as AppRole[];
    expect(roles).toEqual(['finance', 'system_admin']);
  });
});
