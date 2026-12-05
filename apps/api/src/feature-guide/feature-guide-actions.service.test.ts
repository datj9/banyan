import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { FeatureGuideActionsService } from '@/feature-guide/feature-guide-actions.service';
import type { AppRole } from '@/hr/roles.decorator';

function makeService(roleRoutes: Partial<Record<AppRole, string[]>> = {}) {
  const leaveCreate = { create: vi.fn().mockResolvedValue({ request: { id: 'leave-1', status: 'pending' } }) };
  const reimbursementCreate = {
    create: vi.fn().mockResolvedValue({ claim: { id: 'claim-1', status: 'pending' } }),
  };
  const travelCreate = { create: vi.fn().mockResolvedValue({ trip: { id: 'trip-1', status: 'pending' } }) };
  const permissions = {
    getRoutesForRole: vi.fn((role: AppRole) => new Set(roleRoutes[role] ?? [])),
  };
  const service = new FeatureGuideActionsService(
    permissions as never,
    leaveCreate as never,
    reimbursementCreate as never,
    travelCreate as never,
  );
  const req = {
    user: { id: 'user-1', email: 'person@example.com', role: 'employee' as AppRole, extraRoles: [] },
    ip: '127.0.0.1',
  };
  return { service, req, leaveCreate, reimbursementCreate, travelCreate };
}

describe('FeatureGuideActionsService', () => {
  it('rejects users without matching route permission', async () => {
    const { service, req } = makeService({ employee: [] });

    await expect(
      service.execute(req as never, {
        kind: 'create_leave',
        fields: { leaveType: 'annual', startDate: '2026-06-03', endDate: '2026-06-04' },
        clientActionId: 'leave-deny-1',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('uses extraRoles when checking create permissions', async () => {
    const { service, req, reimbursementCreate } = makeService({
      employee: [],
      finance: ['reimbursement.new'],
    });
    req.user.extraRoles = ['finance'];

    await expect(
      service.execute(req as never, {
        kind: 'create_reimbursement',
        fields: { category: 'meals', amountIdr: 120000 },
        clientActionId: 'reimbursement-extra-1',
      }),
    ).resolves.toMatchObject({
      ok: true,
      kind: 'create_reimbursement',
      entityId: 'claim-1',
      route: '/reimbursement',
    });
    expect(reimbursementCreate.create).toHaveBeenCalledWith(req, {
      category: 'meals',
      amountIdr: 120000,
    });
  });

  it('validates leave fields before delegating', async () => {
    const { service, req, leaveCreate } = makeService({ employee: ['leave.new'] });

    await expect(
      service.execute(req as never, {
        kind: 'create_leave',
        fields: { leaveType: 'annual', startDate: 'not-a-date' },
        clientActionId: 'leave-invalid-1',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(leaveCreate.create).not.toHaveBeenCalled();
  });

  it('rejects ownership and workflow override fields', async () => {
    const { service, req, leaveCreate } = makeService({ employee: ['leave.new'] });

    await expect(
      service.execute(req as never, {
        kind: 'create_leave',
        fields: {
          leaveType: 'annual',
          startDate: '2026-06-03',
          endDate: '2026-06-04',
          employeeId: 'other-employee',
          status: 'approved',
        },
        clientActionId: 'leave-override-1',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(leaveCreate.create).not.toHaveBeenCalled();
  });

  it('delegates valid travel actions and returns a stable response', async () => {
    const { service, req, travelCreate } = makeService({ employee: ['travel.new'] });

    await expect(
      service.execute(req as never, {
        kind: 'create_travel',
        fields: {
          destination: 'Singapore',
          startDate: '2026-07-01',
          endDate: '2026-07-04',
          breakdownItems: [{ category: 'meals', amount: 100, currency: 'SGD' }],
        },
        clientActionId: 'travel-ok-1',
      }),
    ).resolves.toMatchObject({
      ok: true,
      kind: 'create_travel',
      entityId: 'trip-1',
      status: 'pending',
      route: '/travel',
    });
    expect(travelCreate.create).toHaveBeenCalledOnce();
  });

  it('dedupes repeated submits with the same clientActionId', async () => {
    const { service, req, leaveCreate } = makeService({ employee: ['leave.new'] });
    const dto = {
      kind: 'create_leave' as const,
      fields: { leaveType: 'annual', startDate: '2026-06-03', endDate: '2026-06-04' },
      clientActionId: 'leave-dedupe-1',
    };

    const first = await service.execute(req as never, dto);
    const second = await service.execute(req as never, dto);

    expect(second).toEqual(first);
    expect(leaveCreate.create).toHaveBeenCalledOnce();
  });

  it('does not dedupe across different users sharing a clientActionId', async () => {
    const { service, req, leaveCreate } = makeService({ employee: ['leave.new'] });
    const dto = {
      kind: 'create_leave' as const,
      fields: { leaveType: 'annual', startDate: '2026-06-03', endDate: '2026-06-04' },
      clientActionId: 'shared-id',
    };
    const otherReq = {
      user: { id: 'user-2', email: 'other@example.com', role: 'employee' as AppRole, extraRoles: [] },
      ip: '127.0.0.1',
    };

    await service.execute(req as never, dto);
    await service.execute(otherReq as never, dto);

    expect(leaveCreate.create).toHaveBeenCalledTimes(2);
  });
});
