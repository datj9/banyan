/**
 * EmailRecipientFilterService unit tests (HR-44 WS2).
 *
 * Tests:
 *   PURE matcher — normalizePattern, matches
 *   SERVICE     — filterRecipients (whitelist-empty, whitelist-non-empty,
 *                 blacklist-wins, fail-closed on DB throw)
 *   CRUD        — addEntry, removeEntry, list
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fromAny } from '@total-typescript/shoehorn';
import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Db } from '@/db/db.module';

// Stub infra modules so they resolve without a real DB.
vi.mock('@/db/db.module', () => ({ DB: Symbol('DB') }));
vi.mock('@/db/schema', () => ({
  emailRecipientFilter: {
    id: 'id',
    pattern: 'pattern',
    listType: 'list_type',
    note: 'note',
    createdBy: 'created_by',
    createdAt: 'created_at',
  },
  emailFilterAuditLog: {
    id: 'id',
    action: 'action',
    pattern: 'pattern',
    listType: 'list_type',
    actorUserId: 'actor_user_id',
    createdAt: 'created_at',
  },
}));
vi.mock('drizzle-orm', () => ({
  eq: vi.fn((_col: unknown, val: unknown) => ({ col: _col, val })),
  and: vi.fn((...args: unknown[]) => ({ and: args })),
  inArray: vi.fn((_col: unknown, vals: unknown) => ({ inArray: vals })),
}));

// ---------------------------------------------------------------------------
// Pure matcher tests — no DB needed
// ---------------------------------------------------------------------------

describe('EmailRecipientFilterService.normalizePattern (pure)', () => {
  it('trims whitespace and lowercases', async () => {
    const { EmailRecipientFilterService } = await import('./email-filter.service');
    expect(EmailRecipientFilterService.normalizePattern('  Alice@X.COM  ')).toBe('alice@x.com');
  });

  it('handles bare domain', async () => {
    const { EmailRecipientFilterService } = await import('./email-filter.service');
    expect(EmailRecipientFilterService.normalizePattern('Example.COM')).toBe('example.com');
  });

  it('handles @domain prefix', async () => {
    const { EmailRecipientFilterService } = await import('./email-filter.service');
    expect(EmailRecipientFilterService.normalizePattern('@Example.com')).toBe('@example.com');
  });

  it('handles full address', async () => {
    const { EmailRecipientFilterService } = await import('./email-filter.service');
    expect(EmailRecipientFilterService.normalizePattern('User@Domain.COM')).toBe('user@domain.com');
  });
});

describe('EmailRecipientFilterService.matches (pure)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('matches exact address case-insensitively', async () => {
    const { EmailRecipientFilterService } = await import('./email-filter.service');
    expect(EmailRecipientFilterService.matches('Alice@X.COM', 'alice@x.com')).toBe(true);
    expect(EmailRecipientFilterService.matches('alice@x.com', 'Alice@X.COM')).toBe(true);
  });

  it('does not match different address', async () => {
    const { EmailRecipientFilterService } = await import('./email-filter.service');
    expect(EmailRecipientFilterService.matches('bob@x.com', 'alice@x.com')).toBe(false);
  });

  it('matches domain pattern (bare domain) against any address in that domain', async () => {
    const { EmailRecipientFilterService } = await import('./email-filter.service');
    expect(EmailRecipientFilterService.matches('alice@x.com', 'x.com')).toBe(true);
    expect(EmailRecipientFilterService.matches('BOB@X.COM', 'x.com')).toBe(true);
  });

  it('matches domain pattern (@domain prefix) against any address in that domain', async () => {
    const { EmailRecipientFilterService } = await import('./email-filter.service');
    expect(EmailRecipientFilterService.matches('alice@x.com', '@x.com')).toBe(true);
    expect(EmailRecipientFilterService.matches('BOB@X.COM', '@x.com')).toBe(true);
  });

  it('does not match domain pattern against address in different domain', async () => {
    const { EmailRecipientFilterService } = await import('./email-filter.service');
    expect(EmailRecipientFilterService.matches('alice@y.com', 'x.com')).toBe(false);
    expect(EmailRecipientFilterService.matches('alice@y.com', '@x.com')).toBe(false);
  });

  it('does not treat full-address pattern as domain', async () => {
    const { EmailRecipientFilterService } = await import('./email-filter.service');
    // 'alice@x.com' pattern should NOT match 'bob@x.com'
    expect(EmailRecipientFilterService.matches('bob@x.com', 'alice@x.com')).toBe(false);
  });

  it('handles malformed/empty input gracefully (no throw)', async () => {
    const { EmailRecipientFilterService } = await import('./email-filter.service');
    expect(() => EmailRecipientFilterService.matches('', '')).not.toThrow();
    expect(() => EmailRecipientFilterService.matches('notanemail', 'x.com')).not.toThrow();
    expect(EmailRecipientFilterService.matches('', 'x.com')).toBe(false);
  });

  it('is case-insensitive for both address and domain pattern', async () => {
    const { EmailRecipientFilterService } = await import('./email-filter.service');
    expect(EmailRecipientFilterService.matches('ALICE@X.COM', 'X.COM')).toBe(true);
    expect(EmailRecipientFilterService.matches('ALICE@X.COM', '@X.COM')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// DB mock factory
// ---------------------------------------------------------------------------

type FilterRow = {
  id: string;
  pattern: string;
  listType: string;
  note: string | null;
  createdBy: string;
  createdAt: Date;
};

function makeDb({ filterRows = [] as FilterRow[], shouldThrow = false } = {}) {
  const insertedRows: unknown[] = [];

  const mockDb = fromAny<Db>({
    select: vi.fn().mockImplementation(() => {
      if (shouldThrow) {
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              limit: vi.fn().mockRejectedValue(new Error('DB connection lost')),
            }),
            then: (_resolve: unknown, reject: (e: Error) => void) =>
              reject(new Error('DB connection lost')),
          }),
        };
      }
      return {
        from: vi.fn().mockReturnValue({
          // Simple select (list all)
          then: (resolve: (rows: FilterRow[]) => void) => {
            resolve(filterRows);
            return Promise.resolve(filterRows);
          },
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue(filterRows.slice(0, 1)),
          }),
        }),
      };
    }),
    insert: vi.fn().mockImplementation(() => ({
      values: vi.fn().mockImplementation((vals: unknown) => {
        insertedRows.push(vals);
        return {
          returning: vi.fn().mockResolvedValue([{ id: 'new-uuid', ...(vals as object) }]),
          then: (resolve: (v: undefined) => void) => resolve(undefined),
        };
      }),
    })),
    delete: vi.fn().mockImplementation(() => ({
      where: vi.fn().mockResolvedValue(undefined),
    })),
  });

  return { mockDb, insertedRows };
}

// ---------------------------------------------------------------------------
// filterRecipients tests
// ---------------------------------------------------------------------------

describe('EmailRecipientFilterService.filterRecipients', () => {
  beforeEach(() => vi.clearAllMocks());

  it('allows all when whitelist empty and no blacklist', async () => {
    const { EmailRecipientFilterService } = await import('./email-filter.service');
    // DB returns empty rows
    const { mockDb } = makeDb({ filterRows: [] });
    const service = new EmailRecipientFilterService(fromAny<Db>(mockDb));

    // Override listAll to return empty
    vi.spyOn(
      service as unknown as { listAll: () => Promise<FilterRow[]> },
      'listAll',
    ).mockResolvedValue([]);

    const result = await service.filterRecipients(['alice@x.com', 'bob@y.com']);

    expect(result.allowed).toEqual(expect.arrayContaining(['alice@x.com', 'bob@y.com']));
    expect(result.blocked).toEqual([]);
  });

  it('blocks blacklisted address', async () => {
    const { EmailRecipientFilterService } = await import('./email-filter.service');
    const { mockDb } = makeDb();
    const service = new EmailRecipientFilterService(fromAny<Db>(mockDb));

    const blacklistRow: FilterRow = {
      id: 'bl-1',
      pattern: 'alice@x.com',
      listType: 'blacklist',
      note: null,
      createdBy: 'admin',
      createdAt: new Date(),
    };
    vi.spyOn(
      service as unknown as { listAll: () => Promise<FilterRow[]> },
      'listAll',
    ).mockResolvedValue([blacklistRow]);

    const result = await service.filterRecipients(['alice@x.com', 'bob@y.com']);

    expect(result.blocked).toContain('alice@x.com');
    expect(result.allowed).toContain('bob@y.com');
    expect(result.allowed).not.toContain('alice@x.com');
  });

  it('whitelist non-empty — only allows whitelisted addresses', async () => {
    const { EmailRecipientFilterService } = await import('./email-filter.service');
    const { mockDb } = makeDb();
    const service = new EmailRecipientFilterService(fromAny<Db>(mockDb));

    const whitelistRow: FilterRow = {
      id: 'wl-1',
      pattern: 'alice@x.com',
      listType: 'whitelist',
      note: null,
      createdBy: 'admin',
      createdAt: new Date(),
    };
    vi.spyOn(
      service as unknown as { listAll: () => Promise<FilterRow[]> },
      'listAll',
    ).mockResolvedValue([whitelistRow]);

    const result = await service.filterRecipients(['alice@x.com', 'bob@y.com']);

    expect(result.allowed).toContain('alice@x.com');
    expect(result.blocked).toContain('bob@y.com');
  });

  it('blacklist wins over whitelist', async () => {
    const { EmailRecipientFilterService } = await import('./email-filter.service');
    const { mockDb } = makeDb();
    const service = new EmailRecipientFilterService(fromAny<Db>(mockDb));

    const rows: FilterRow[] = [
      {
        id: 'wl-1',
        pattern: 'alice@x.com',
        listType: 'whitelist',
        note: null,
        createdBy: 'admin',
        createdAt: new Date(),
      },
      {
        id: 'bl-1',
        pattern: 'alice@x.com',
        listType: 'blacklist',
        note: null,
        createdBy: 'admin',
        createdAt: new Date(),
      },
    ];
    vi.spyOn(
      service as unknown as { listAll: () => Promise<FilterRow[]> },
      'listAll',
    ).mockResolvedValue(rows);

    const result = await service.filterRecipients(['alice@x.com']);

    expect(result.blocked).toContain('alice@x.com');
    expect(result.allowed).not.toContain('alice@x.com');
  });

  it('fail-closed: treats all addresses as blocked when DB throws', async () => {
    const { EmailRecipientFilterService } = await import('./email-filter.service');
    const { mockDb } = makeDb();
    const service = new EmailRecipientFilterService(fromAny<Db>(mockDb));

    vi.spyOn(
      service as unknown as { listAll: () => Promise<FilterRow[]> },
      'listAll',
    ).mockRejectedValue(new Error('DB timeout'));

    const result = await service.filterRecipients(['alice@x.com', 'bob@y.com']);

    expect(result.blocked).toContain('alice@x.com');
    expect(result.blocked).toContain('bob@y.com');
    expect(result.allowed).toEqual([]);
  });

  it('blacklist domain pattern blocks matching addresses', async () => {
    const { EmailRecipientFilterService } = await import('./email-filter.service');
    const { mockDb } = makeDb();
    const service = new EmailRecipientFilterService(fromAny<Db>(mockDb));

    const blacklistRow: FilterRow = {
      id: 'bl-2',
      pattern: 'x.com',
      listType: 'blacklist',
      note: null,
      createdBy: 'admin',
      createdAt: new Date(),
    };
    vi.spyOn(
      service as unknown as { listAll: () => Promise<FilterRow[]> },
      'listAll',
    ).mockResolvedValue([blacklistRow]);

    const result = await service.filterRecipients(['alice@x.com', 'bob@x.com', 'charlie@y.com']);

    expect(result.blocked).toContain('alice@x.com');
    expect(result.blocked).toContain('bob@x.com');
    expect(result.allowed).toContain('charlie@y.com');
  });
});

// ---------------------------------------------------------------------------
// DB mock with transaction support (for addEntry / removeEntry)
// ---------------------------------------------------------------------------

type InsertedRow = Record<string, unknown>;

function makeDbWithTx({
  existingRow = null as FilterRow | null,
  insertError = null as Error | null,
} = {}) {
  const insertedRows: InsertedRow[] = [];

  const txMock = {
    insert: vi.fn().mockImplementation(() => ({
      values: vi.fn().mockImplementation((vals: InsertedRow) => {
        if (insertError) {
          return { returning: vi.fn().mockRejectedValue(insertError) };
        }
        insertedRows.push(vals);
        return {
          returning: vi.fn().mockResolvedValue([{ id: 'new-uuid', ...vals }]),
          then: (resolve: (v: undefined) => void) => resolve(undefined),
        };
      }),
    })),
    delete: vi.fn().mockImplementation(() => ({
      where: vi.fn().mockResolvedValue(undefined),
    })),
  };

  const mockDb = fromAny<Db>({
    select: vi.fn().mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          limit: vi.fn().mockResolvedValue(existingRow ? [existingRow] : []),
        }),
      }),
    }),
    transaction: vi
      .fn()
      .mockImplementation(async (callback: (tx: typeof txMock) => Promise<unknown>) => {
        return callback(txMock);
      }),
  });

  return { mockDb, insertedRows, txMock };
}

// ---------------------------------------------------------------------------
// addEntry / removeEntry tests
// ---------------------------------------------------------------------------

describe('EmailRecipientFilterService.addEntry', () => {
  beforeEach(() => vi.clearAllMocks());

  it('inserts row with note and audit log inside a transaction', async () => {
    const { EmailRecipientFilterService } = await import('./email-filter.service');
    const { mockDb, insertedRows, txMock } = makeDbWithTx();
    const service = new EmailRecipientFilterService(fromAny<Db>(mockDb));

    const result = await service.addEntry('Alice@X.COM', 'whitelist', 'actor-1', 'test note');

    // transaction was called once
    expect(mockDb.transaction).toHaveBeenCalledOnce();

    // two inserts inside tx: one for the filter entry, one for the audit log
    expect(txMock.insert).toHaveBeenCalledTimes(2);

    // first insert captured row — note must be present
    const filterInsert = insertedRows[0];
    expect(filterInsert).toMatchObject({
      pattern: 'alice@x.com',
      listType: 'whitelist',
      createdBy: 'actor-1',
      note: 'test note',
    });

    expect(result).toMatchObject({
      pattern: 'alice@x.com',
      listType: 'whitelist',
      note: 'test note',
    });
  });

  it('inserts row with note: null when note omitted', async () => {
    const { EmailRecipientFilterService } = await import('./email-filter.service');
    const { mockDb, insertedRows } = makeDbWithTx();
    const service = new EmailRecipientFilterService(fromAny<Db>(mockDb));

    await service.addEntry('x.com', 'blacklist', 'actor-2');

    const filterInsert = insertedRows[0];
    expect(filterInsert).toMatchObject({ note: null });
  });

  it('normalizes pattern before insert', async () => {
    const { EmailRecipientFilterService } = await import('./email-filter.service');
    const { mockDb, insertedRows } = makeDbWithTx();
    const service = new EmailRecipientFilterService(fromAny<Db>(mockDb));

    await service.addEntry('  BOB@Example.COM  ', 'blacklist', 'actor-3');

    expect((insertedRows[0] as Record<string, unknown>).pattern).toBe('bob@example.com');
  });

  it('throws ConflictException (409) on duplicate (pg error 23505)', async () => {
    const { EmailRecipientFilterService } = await import('./email-filter.service');
    const pgUniqueError = Object.assign(new Error('duplicate key'), { code: '23505' });
    const { mockDb } = makeDbWithTx({ insertError: pgUniqueError });
    const service = new EmailRecipientFilterService(fromAny<Db>(mockDb));

    await expect(service.addEntry('alice@x.com', 'whitelist', 'actor-4')).rejects.toThrow(
      ConflictException,
    );
  });

  it('throws BadRequestException on invalid listType', async () => {
    const { EmailRecipientFilterService } = await import('./email-filter.service');
    const { mockDb } = makeDbWithTx();
    const service = new EmailRecipientFilterService(fromAny<Db>(mockDb));

    // @ts-expect-error intentionally passing invalid value
    await expect(service.addEntry('x.com', 'invalid', 'actor-5')).rejects.toThrow(
      BadRequestException,
    );
  });
});

describe('EmailRecipientFilterService.removeEntry', () => {
  beforeEach(() => vi.clearAllMocks());

  const existingRow: FilterRow = {
    id: 'entry-1',
    pattern: 'alice@x.com',
    listType: 'whitelist',
    note: null,
    createdBy: 'admin',
    createdAt: new Date(),
  };

  it('deletes row and inserts audit log inside a transaction', async () => {
    const { EmailRecipientFilterService } = await import('./email-filter.service');
    const { mockDb, txMock } = makeDbWithTx({ existingRow });
    const service = new EmailRecipientFilterService(fromAny<Db>(mockDb));

    await service.removeEntry('entry-1', 'actor-6');

    expect(mockDb.transaction).toHaveBeenCalledOnce();
    expect(txMock.delete).toHaveBeenCalledOnce();
    expect(txMock.insert).toHaveBeenCalledOnce();
  });

  it('throws BadRequestException when entry not found', async () => {
    const { EmailRecipientFilterService } = await import('./email-filter.service');
    const { mockDb } = makeDbWithTx({ existingRow: null });
    const service = new EmailRecipientFilterService(fromAny<Db>(mockDb));

    await expect(service.removeEntry('nonexistent', 'actor-7')).rejects.toThrow(
      BadRequestException,
    );
  });
});
