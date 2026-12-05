/**
 * EmailFilterAdminController unit tests (HR-44 WS4).
 *
 * Tests:
 *   1. list() returns filter.list()
 *   2. add() calls filter.addEntry + returns created entry
 *   3. remove() calls filter.removeEntry + returns { id }
 *   4. add() with invalid listType → BadRequestException (400)
 *   5. remove() with unknown id → BadRequestException (via filter)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fromAny } from '@total-typescript/shoehorn';
import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Request } from 'express';
import type {
  EmailRecipientFilterService,
  FilterEntry,
} from '@/notifications/email-filter.service';
import type { AppRole } from '@/hr/roles.decorator';

// Stub guard/decorator modules so they resolve without NestJS DI.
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
vi.mock('@/notifications/email-filter.service', () => ({
  EmailRecipientFilterService: class {},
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

const SAMPLE_ENTRY: FilterEntry = {
  id: 'entry-uuid-1',
  pattern: 'alice@x.com',
  listType: 'whitelist',
  note: null,
  createdBy: 'actor-id',
  createdAt: new Date('2026-01-01T00:00:00Z'),
};

function makeMockFilter({
  addError = null as Error | null,
  removeError = null as Error | null,
} = {}): EmailRecipientFilterService {
  return fromAny<EmailRecipientFilterService>({
    list: vi.fn().mockResolvedValue({
      whitelist: [SAMPLE_ENTRY],
      blacklist: [],
    }),
    addEntry: vi.fn().mockImplementation(async (_pattern: string, _listType: string) => {
      if (addError) throw addError;
      return SAMPLE_ENTRY;
    }),
    removeEntry: vi.fn().mockImplementation(async (_id: string) => {
      if (removeError) throw removeError;
    }),
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('EmailFilterAdminController', () => {
  beforeEach(() => vi.clearAllMocks());

  it('list() returns filter.list()', async () => {
    const filter = makeMockFilter();
    const { EmailFilterAdminController } = await import('./email-filter-admin.controller');
    const controller = new EmailFilterAdminController(filter);

    const result = await controller.list();

    expect(filter.list).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ whitelist: [{ id: 'entry-uuid-1' }], blacklist: [] });
  });

  it('add() calls addEntry with correct args including note and returns the created entry', async () => {
    const filter = makeMockFilter();
    const { EmailFilterAdminController } = await import('./email-filter-admin.controller');
    const controller = new EmailFilterAdminController(filter);

    const result = await controller.add(
      makeRequest('user-123'),
      fromAny({ pattern: 'alice@x.com', listType: 'whitelist', note: 'test note' }),
    );

    expect(filter.addEntry).toHaveBeenCalledWith(
      'alice@x.com',
      'whitelist',
      'user-123',
      'test note',
    );
    expect(result).toMatchObject({ id: 'entry-uuid-1' });
  });

  it('add() forwards undefined note when note is omitted', async () => {
    const filter = makeMockFilter();
    const { EmailFilterAdminController } = await import('./email-filter-admin.controller');
    const controller = new EmailFilterAdminController(filter);

    await controller.add(
      makeRequest('user-123'),
      fromAny({ pattern: 'alice@x.com', listType: 'whitelist' }),
    );

    expect(filter.addEntry).toHaveBeenCalledWith('alice@x.com', 'whitelist', 'user-123', undefined);
  });

  it('add() with duplicate pattern → ConflictException (409) propagates', async () => {
    const filter = makeMockFilter({
      addError: new ConflictException('pattern already exists in whitelist'),
    });
    const { EmailFilterAdminController } = await import('./email-filter-admin.controller');
    const controller = new EmailFilterAdminController(filter);

    await expect(
      controller.add(
        makeRequest(),
        fromAny({ pattern: 'alice@x.com', listType: 'whitelist', note: undefined }),
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('remove() calls removeEntry and returns { id }', async () => {
    const filter = makeMockFilter();
    const { EmailFilterAdminController } = await import('./email-filter-admin.controller');
    const controller = new EmailFilterAdminController(filter);

    const result = await controller.remove(makeRequest('hr-user'), 'entry-uuid-1');

    expect(filter.removeEntry).toHaveBeenCalledWith('entry-uuid-1', 'hr-user');
    expect(result).toEqual({ id: 'entry-uuid-1' });
  });

  it('add() with invalid listType throws BadRequestException', async () => {
    const filter = makeMockFilter({
      addError: new BadRequestException("invalid list type: 'invalid'"),
    });
    const { EmailFilterAdminController } = await import('./email-filter-admin.controller');
    const controller = new EmailFilterAdminController(filter);

    await expect(
      controller.add(
        makeRequest(),
        fromAny({ pattern: 'x@y.com', listType: 'invalid', note: undefined }),
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('remove() with unknown id propagates BadRequestException', async () => {
    const filter = makeMockFilter({
      removeError: new BadRequestException("email filter entry not found: 'nonexistent'"),
    });
    const { EmailFilterAdminController } = await import('./email-filter-admin.controller');
    const controller = new EmailFilterAdminController(filter);

    await expect(controller.remove(makeRequest(), 'nonexistent')).rejects.toThrow(
      BadRequestException,
    );
  });
});
