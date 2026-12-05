import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ExchangeRateService, SYSTEM_EXCHANGE_RATE_ACTOR_ID } from '@/hr/exchange-rate.service';

type Row = {
  id: string;
  fromCurrency: string;
  toCurrency: string;
  rate: string;
  effectiveDate: string;
  source: string;
};

function makeFakeDb(initialRows: Row[] = []) {
  const rows: Row[] = [...initialRows];
  const auditLog: Array<Record<string, unknown>> = [];

  const builder = {
    rows,
    auditLog,
    select: vi.fn().mockImplementation(() => builder),
    from: vi.fn().mockImplementation(() => builder),
    where: vi.fn().mockImplementation(() => builder),
    orderBy: vi.fn().mockImplementation(() => Promise.resolve(rows)),
    limit: vi.fn().mockImplementation(() => Promise.resolve(rows.slice(0, 1))),

    // insert path
    insert: vi.fn().mockImplementation((table: unknown) => {
      builder.lastTable = table;
      return builder;
    }),
    values: vi.fn().mockImplementation((vals: Row) => {
      builder.pendingInsert = vals;
      return builder;
    }),
    onConflictDoUpdate: vi.fn().mockImplementation(({ set }: { set: Partial<Row> }) => {
      builder.pendingUpdate = set;
      return builder;
    }),
    returning: vi.fn().mockImplementation(() => {
      if (builder.pendingDelete) {
        const idx = rows.findIndex((r) => r.id === builder.pendingDelete);
        const removed = idx >= 0 ? rows.splice(idx, 1)[0] : undefined;
        builder.pendingDelete = undefined;
        return Promise.resolve(removed ? [removed] : []);
      }
      if (builder.pendingUpdateById) {
        const idx = rows.findIndex((r) => r.id === builder.pendingUpdateById);
        if (idx >= 0) {
          rows[idx] = { ...rows[idx]!, ...builder.pendingPatch };
          const result = rows[idx]!;
          builder.pendingUpdateById = undefined;
          builder.pendingPatch = undefined;
          return Promise.resolve([result]);
        }
        builder.pendingUpdateById = undefined;
        return Promise.resolve([]);
      }
      // insert / upsert path
      if (builder.lastTable === 'salaryAccessLog') {
        auditLog.push(builder.pendingInsert as Record<string, unknown>);
        builder.pendingInsert = undefined;
        builder.lastTable = undefined;
        return Promise.resolve([]);
      }
      const pending = builder.pendingInsert!;
      const existing = rows.find(
        (r) =>
          r.fromCurrency === pending.fromCurrency &&
          r.toCurrency === pending.toCurrency &&
          r.effectiveDate === pending.effectiveDate,
      );
      if (existing && builder.pendingUpdate) {
        Object.assign(existing, builder.pendingUpdate);
        builder.pendingInsert = undefined;
        builder.pendingUpdate = undefined;
        return Promise.resolve([existing]);
      }
      const row: Row = { id: `id-${rows.length + 1}`, ...pending } as Row;
      rows.push(row);
      builder.pendingInsert = undefined;
      builder.pendingUpdate = undefined;
      return Promise.resolve([row]);
    }),

    // update path
    update: vi.fn().mockImplementation(() => builder),
    set: vi.fn().mockImplementation((patch: Partial<Row>) => {
      builder.pendingPatch = patch;
      return builder;
    }),

    // delete path
    delete: vi.fn().mockImplementation(() => builder),
  } as unknown as Record<string, unknown> & {
    rows: Row[];
    auditLog: Array<Record<string, unknown>>;
    pendingInsert?: Row;
    pendingUpdate?: Partial<Row>;
    pendingPatch?: Partial<Row>;
    pendingUpdateById?: string;
    pendingDelete?: string;
    lastTable?: unknown;
  };

  // Capture the where conditions to detect by-id operations
  const origWhere = builder.where as unknown as ReturnType<typeof vi.fn>;
  origWhere.mockImplementation((cond: { __id?: string } | undefined) => {
    if (cond && typeof cond === 'object' && '__id' in cond) {
      builder.pendingUpdateById = cond.__id;
      builder.pendingDelete = cond.__id;
    }
    return builder;
  });

  return builder;
}

describe('ExchangeRateService', () => {
  let oxrFx: { getHistoricalRate: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    oxrFx = { getHistoricalRate: vi.fn() };
  });

  it('rejects unsupported currency pairs on manual upsert', async () => {
    const db = makeFakeDb();
    const svc = new ExchangeRateService(db as never, oxrFx as never);
    await expect(
      svc.upsertManual('actor-1', {
        fromCurrency: 'JPY',
        toCurrency: 'IDR',
        rate: 100,
        effectiveDate: '2026-05-20',
      }),
    ).rejects.toThrow(/unsupported fromCurrency/);
  });

  it('rejects same fromCurrency and toCurrency', async () => {
    const db = makeFakeDb();
    const svc = new ExchangeRateService(db as never, oxrFx as never);
    await expect(
      svc.upsertManual('actor-1', {
        fromCurrency: 'USD',
        toCurrency: 'USD',
        rate: 1,
        effectiveDate: '2026-05-20',
      }),
    ).rejects.toThrow(/must differ/);
  });

  it('fetchAndPersistDaily iterates all 6 directed pairs in {IDR, USD, VND}', async () => {
    oxrFx.getHistoricalRate.mockResolvedValue({ rate: '1.00000000' });
    const db = makeFakeDb();
    const svc = new ExchangeRateService(db as never, oxrFx as never);

    const result = await svc.fetchAndPersistDaily('2026-05-20');

    expect(result.persisted).toBe(6);
    expect(result.failures).toHaveLength(0);
    expect(oxrFx.getHistoricalRate).toHaveBeenCalledTimes(6);
    const pairs = oxrFx.getHistoricalRate.mock.calls.map(([from, to]) => `${from}->${to}`);
    expect(pairs.sort()).toEqual([
      'IDR->USD',
      'IDR->VND',
      'USD->IDR',
      'USD->VND',
      'VND->IDR',
      'VND->USD',
    ]);
  });

  it('fetchAndPersistDaily records failures when provider returns null', async () => {
    oxrFx.getHistoricalRate.mockResolvedValue(null);
    const db = makeFakeDb();
    const svc = new ExchangeRateService(db as never, oxrFx as never);

    const result = await svc.fetchAndPersistDaily('2026-05-20');
    expect(result.persisted).toBe(0);
    expect(result.failures).toHaveLength(6);
  });

  it('exposes SYSTEM actor id used for auto-fetched rates', () => {
    // The constant is a real UUIDv4 shape (all zeros nil-UUID) so DB writes
    // pass the uuid column check while making system-vs-human rows easy to
    // distinguish in queries.
    expect(SYSTEM_EXCHANGE_RATE_ACTOR_ID).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
  });
});
