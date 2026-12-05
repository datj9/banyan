/**
 * NotificationsAdminController unit tests (HR-43 WS6).
 *
 * Tests:
 *   1. list() delegates to gate.getCatalogWithState().
 *   2. toggle() calls gate.setEnabled with correct args + returns {key, enabled}.
 *   3. toggle() rejects non-boolean body (BadRequestException).
 *   4. toggle() rejects unknown key (BadRequestException via gate).
 *   5. disableAll() calls gate.setAll(false, ...).
 *   6. enableAll() calls gate.setAll(true, ...).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fromAny } from '@total-typescript/shoehorn';
import { BadRequestException } from '@nestjs/common';
import type { Request } from 'express';
import type { NotificationGateService } from '@/notifications/notification-gate.service';
import type { AppRole } from '@/hr/roles.decorator';

// Stub modules that require real infra or NestJS DI to resolve.
vi.mock('@/auth/jwt-auth.guard', () => ({ JwtAuthGuard: class {} }));
vi.mock('@/hr/roles.guard', () => ({ RolesGuard: class {} }));
vi.mock('@/hr/roles.decorator', () => ({
  Roles: () => () => undefined,
}));
vi.mock('@/permissions/route-permission.guard', () => ({ RoutePermissionGuard: class {} }));
vi.mock('@/permissions/requires-route.decorator', () => ({
  RequiresRoute: () => () => undefined,
}));
// Stub class export (not `{}`): the controller's @Injectable constructor emits
// design:paramtypes metadata referencing this class as a runtime value, which
// the coverage config (SWC) materializes — an empty mock leaves it undefined.
vi.mock('@/notifications/notification-gate.service', () => ({
  NotificationGateService: class {},
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function makeRequest(
  userId = 'actor-id',
): Request & { user: { id: string; email: string; role: AppRole } } {
  return fromAny<Request & { user: { id: string; email: string; role: AppRole } }>({
    user: { id: userId, email: 'hr@example.com', role: 'hr' as AppRole },
  });
}

function makeMockGate({ setEnabledError = null as Error | null } = {}): NotificationGateService {
  return fromAny<NotificationGateService>({
    getCatalogWithState: vi
      .fn()
      .mockResolvedValue([
        { key: 'payslip_password', name: 'Payslip password delivery', enabled: true },
      ]),
    setEnabled: vi.fn().mockImplementation(async (key: string) => {
      if (setEnabledError) throw setEnabledError;
      if (key === 'nonexistent_key')
        throw new BadRequestException(`unknown notification key: '${key}'`);
    }),
    setAll: vi.fn().mockResolvedValue(undefined),
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe('NotificationsAdminController', () => {
  beforeEach(() => vi.clearAllMocks());

  it('list() returns catalog with state from gate', async () => {
    const gate = makeMockGate();
    const { NotificationsAdminController } = await import('./notifications-admin.controller');
    const controller = new NotificationsAdminController(gate);

    const result = await controller.list();

    expect(gate.getCatalogWithState).toHaveBeenCalledOnce();
    expect(Array.isArray(result)).toBe(true);
    expect((result as Array<unknown>)[0]).toMatchObject({ key: 'payslip_password' });
  });

  it('toggle() calls setEnabled with correct args and returns {key, enabled}', async () => {
    const gate = makeMockGate();
    const { NotificationsAdminController } = await import('./notifications-admin.controller');
    const controller = new NotificationsAdminController(gate);

    const result = await controller.toggle(
      makeRequest('user-123'),
      'finance_digest',
      fromAny({ enabled: false }),
    );

    expect(gate.setEnabled).toHaveBeenCalledWith('finance_digest', false, 'user-123');
    expect(result).toEqual({ key: 'finance_digest', enabled: false });
  });

  it('toggle() throws BadRequestException when enabled is not boolean', async () => {
    const gate = makeMockGate();
    const { NotificationsAdminController } = await import('./notifications-admin.controller');
    const controller = new NotificationsAdminController(gate);

    await expect(
      controller.toggle(makeRequest(), 'finance_digest', fromAny({ enabled: 'yes' })),
    ).rejects.toThrow(BadRequestException);
  });

  it('toggle() propagates BadRequestException for unknown key', async () => {
    const gate = makeMockGate();
    const { NotificationsAdminController } = await import('./notifications-admin.controller');
    const controller = new NotificationsAdminController(gate);

    await expect(
      controller.toggle(makeRequest(), 'nonexistent_key', fromAny({ enabled: false })),
    ).rejects.toThrow(BadRequestException);
  });

  it('disableAll() calls gate.setAll(false, actorId)', async () => {
    const gate = makeMockGate();
    const { NotificationsAdminController } = await import('./notifications-admin.controller');
    const controller = new NotificationsAdminController(gate);

    const result = await controller.disableAll(makeRequest('hr-user'));

    expect(gate.setAll).toHaveBeenCalledWith(false, 'hr-user');
    expect(result).toEqual({ enabled: false });
  });

  it('enableAll() calls gate.setAll(true, actorId)', async () => {
    const gate = makeMockGate();
    const { NotificationsAdminController } = await import('./notifications-admin.controller');
    const controller = new NotificationsAdminController(gate);

    const result = await controller.enableAll(makeRequest('hr-user'));

    expect(gate.setAll).toHaveBeenCalledWith(true, 'hr-user');
    expect(result).toEqual({ enabled: true });
  });
});
