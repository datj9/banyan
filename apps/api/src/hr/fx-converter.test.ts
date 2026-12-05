/**
 * Unit tests for the pure FX conversion helpers (HR-13).
 *
 * Tests cover:
 * - Same-currency conversion (rate=1, no DB query, no exchangeRateId)
 * - Cross-currency conversion with a mocked DB row
 * - Missing rate → StructuredHttpException with REIMB_FX_RATE_MISSING
 * - homeCurrency derivation for ID, VN, and unknown country codes
 */

import { describe, it, expect } from 'vitest';
import {
  convertAmount,
  homeCurrency,
  multiplyByRate,
  REIMBURSEMENT_CURRENCIES,
} from '@/hr/fx-converter';
import { StructuredHttpException } from '@/common/errors/structured-http.exception';
import { REIMB_ERROR_CODES } from '@/common/errors/reimbursement-error-codes';

// ─── Minimal typed mock for FxDb ─────────────────────────────────────────────

function makeDb(rows: Array<{ id: string; rate: string }>) {
  return {
    select: () => ({
      from: () => ({
        where: () => ({
          orderBy: () => ({
            limit: async () => rows,
          }),
        }),
      }),
    }),
  };
}

/**
 * Two-call mock: returns `primaryRows` on the first select() and
 * `fallbackRows` on the second. Used to exercise convertAmount's
 * fallback path (no rate on/before asOfDate → oldest rate available).
 */
function makeDbWithFallback(
  primaryRows: Array<{ id: string; rate: string }>,
  fallbackRows: Array<{ id: string; rate: string }>,
) {
  let call = 0;
  return {
    select: () => ({
      from: () => ({
        where: () => ({
          orderBy: () => ({
            limit: async () => {
              call += 1;
              return call === 1 ? primaryRows : fallbackRows;
            },
          }),
        }),
      }),
    }),
  };
}

// ─── homeCurrency ─────────────────────────────────────────────────────────────

describe('homeCurrency', () => {
  it('ID → IDR', () => {
    expect(homeCurrency('ID')).toBe('IDR');
  });

  it('VN → VND', () => {
    expect(homeCurrency('VN')).toBe('VND');
  });

  it('unknown country → null (no silent default)', () => {
    expect(homeCurrency('SG')).toBeNull();
    expect(homeCurrency('')).toBeNull();
    expect(homeCurrency('US')).toBeNull();
  });
});

// ─── multiplyByRate — BigInt precision ────────────────────────────────────────

describe('multiplyByRate — 2-decimal-precision BigInt domain', () => {
  it('integer amount: 10 USD × 15500 = 155000', () => {
    expect(multiplyByRate(10, '15500.00000000')).toBe(155_000);
  });

  it('fractional amount preserves cents: 193.85 USD × 15500 = 3_004_675', () => {
    // The bug screenshot showed USD 19385 instead of $193.85 (input stripped
    // the decimal). This vector locks in that 193.85 multiplies cleanly.
    expect(multiplyByRate(193.85, '15500.00000000')).toBe(3_004_675);
  });

  it('fractional amount + fractional rate: 1.50 × 0.5 = 0.75', () => {
    expect(multiplyByRate(1.5, '0.50000000')).toBe(0.75);
  });

  it('fractional rate: 100000 IDR × 1.58 = 158000', () => {
    expect(multiplyByRate(100_000, '1.58000000')).toBe(158_000);
  });

  it('sub-1 rate: 1000000 VND × 0.63291139 = 632911.39', () => {
    // Old behaviour rounded to whole integer (632_911). New scaled math
    // preserves cents: 1_000_000 × 0.63291139 = 632911.39 exactly.
    expect(multiplyByRate(1_000_000, '0.63291139')).toBe(632_911.39);
  });

  it('large amount edge value: 999_999_999 × 0.63291139 = 632_911_389.37', () => {
    // True value 632_911_389.367..., rounded half-up to cents → .37.
    expect(multiplyByRate(999_999_999, '0.63291139')).toBe(632_911_389.37);
  });

  it('rate with exactly 8 decimal places preserved', () => {
    // 1 × 0.00000001 = 0 (rounds down at cents)
    expect(multiplyByRate(1, '0.00000001')).toBe(0);
    // 5 × 0.10000000 = 0.5 exact (no rounding at cents — already at 1dp)
    expect(multiplyByRate(5, '0.10000000')).toBe(0.5);
  });

  it('rate string without decimal part is handled', () => {
    expect(multiplyByRate(3, '2')).toBe(6);
  });
});

// ─── convertAmount ────────────────────────────────────────────────────────────

describe('convertAmount — same currency (no DB query)', () => {
  it('returns amount unchanged with null exchangeRateId', async () => {
    const db = makeDb([]); // DB should not be called
    const result = await convertAmount(db, 50_000, 'IDR', 'IDR', '2026-01-15');
    expect(result.convertedAmount).toBe(50_000);
    expect(result.exchangeRateId).toBeNull();
  });

  it('works for USD→USD', async () => {
    const db = makeDb([]);
    const result = await convertAmount(db, 100, 'USD', 'USD', '2026-01-15');
    expect(result.convertedAmount).toBe(100);
    expect(result.exchangeRateId).toBeNull();
  });
});

describe('convertAmount — cross-currency', () => {
  it('USD→IDR: applies rate and rounds to integer', async () => {
    const db = makeDb([{ id: 'rate-uuid-1', rate: '15500.00000000' }]);
    const result = await convertAmount(db, 10, 'USD', 'IDR', '2026-01-15');
    // 10 * 15500 = 155000
    expect(result.convertedAmount).toBe(155_000);
    expect(result.exchangeRateId).toBe('rate-uuid-1');
  });

  it('IDR→VND: applies fractional rate and rounds', async () => {
    const db = makeDb([{ id: 'rate-uuid-2', rate: '1.58000000' }]);
    const result = await convertAmount(db, 100_000, 'IDR', 'VND', '2026-01-15');
    // 100000 * 1.58 = 158000
    expect(result.convertedAmount).toBe(158_000);
    expect(result.exchangeRateId).toBe('rate-uuid-2');
  });

  it('VND→IDR: applies sub-1 rate, preserves cents', async () => {
    const db = makeDb([{ id: 'rate-uuid-3', rate: '0.63291139' }]);
    const result = await convertAmount(db, 1_000_000, 'VND', 'IDR', '2026-01-15');
    expect(result.convertedAmount).toBe(632_911.39);
    expect(result.exchangeRateId).toBe('rate-uuid-3');
  });

  it('USD→IDR with fractional USD amount: 193.85 × 15500 = 3_004_675', async () => {
    // Regression: input form now allows decimal entry (Bug A). FX must
    // handle 2-decimal amounts without truncating to integer.
    const db = makeDb([{ id: 'rate-uuid-4', rate: '15500.00000000' }]);
    const result = await convertAmount(db, 193.85, 'USD', 'IDR', '2026-01-15');
    expect(result.convertedAmount).toBe(3_004_675);
    expect(result.exchangeRateId).toBe('rate-uuid-4');
  });

  it('USD→VND with fractional USD amount: 50.00 × 24500 = 1_225_000', async () => {
    const db = makeDb([{ id: 'rate-uuid-5', rate: '24500.00000000' }]);
    const result = await convertAmount(db, 50, 'USD', 'VND', '2026-01-15');
    expect(result.convertedAmount).toBe(1_225_000);
  });
});

describe('convertAmount — fallback to oldest rate for historical dates', () => {
  it('uses oldest available rate when allowFallback:true and none exists on/before asOfDate', async () => {
    // Primary lookup (on/before 2012-09-13) returns nothing; fallback returns
    // the oldest available rate (e.g. seeded in 2024).
    const db = makeDbWithFallback([], [{ id: 'oldest-rate', rate: '0.63291139' }]);
    const result = await convertAmount(db, 1_900_000, 'VND', 'IDR', '2012-09-13', {
      allowFallback: true,
    });
    // 1_900_000 × 0.63291139 = 1_202_531.641 → half-up to cents = 1_202_531.64
    expect(result.convertedAmount).toBe(1_202_531.64);
    expect(result.exchangeRateId).toBe('oldest-rate');
  });

  it('does NOT fall back by default — financial callers stay strict', async () => {
    // Primary returns nothing. With the default (allowFallback: false), the
    // converter must throw rather than silently using a 2024 rate for a 2012
    // claim. This guards reimbursement payout + travel-expense persistence.
    const db = makeDbWithFallback([], [{ id: 'oldest-rate', rate: '0.63291139' }]);
    let thrown: StructuredHttpException | null = null;
    try {
      await convertAmount(db, 1_900_000, 'VND', 'IDR', '2012-09-13');
    } catch (e) {
      thrown = e as StructuredHttpException;
    }
    expect(thrown).not.toBeNull();
    expect(thrown!.code).toBe(REIMB_ERROR_CODES.FX_RATE_MISSING);
    // The strict path's message must still cite the asOfDate so admins know what to fix.
    expect(thrown!.message).toContain('on or before 2012-09-13');
  });

  it('throws when allowFallback:true but fallback also returns no rate', async () => {
    // No primary AND no fallback → the pair has no rate at all. Should
    // throw with a message that omits the asOfDate (the date is not the
    // problem — the missing pair is).
    const db = makeDbWithFallback([], []);
    let thrown: StructuredHttpException | null = null;
    try {
      await convertAmount(db, 100, 'USD', 'IDR', '2012-09-13', { allowFallback: true });
    } catch (e) {
      thrown = e as StructuredHttpException;
    }
    expect(thrown).not.toBeNull();
    expect(thrown!.code).toBe(REIMB_ERROR_CODES.FX_RATE_MISSING);
    expect(thrown!.message).not.toContain('on or before');
  });

  it('skips fallback path when primary lookup finds a rate', async () => {
    // Primary returns a row → fallback rows should not be consulted, even
    // when allowFallback is true. The mock would return a different id on
    // the second call, so asserting the primary id confirms we short-circuit.
    const db = makeDbWithFallback(
      [{ id: 'primary-rate', rate: '15500.00000000' }],
      [{ id: 'fallback-rate', rate: '0.00000001' }],
    );
    const result = await convertAmount(db, 10, 'USD', 'IDR', '2026-01-15', {
      allowFallback: true,
    });
    expect(result.exchangeRateId).toBe('primary-rate');
    expect(result.convertedAmount).toBe(155_000);
  });
});

describe('convertAmount — OpenExchangeRates fallbackService', () => {
  it('consults fallbackService when DB lookup misses and uses returned rate', async () => {
    const db = makeDbWithFallback([], []); // both DB paths miss
    const fallbackService = {
      getHistoricalRate: async (from: string, to: string, asOfDate: string) => {
        expect(from).toBe('USD');
        expect(to).toBe('IDR');
        expect(asOfDate).toBe('2019-03-01');
        return { rate: '14200.00000000' }; // historical USD→IDR
      },
    };
    const result = await convertAmount(db, 100, 'USD', 'IDR', '2019-03-01', {
      fallbackService,
    });
    expect(result.convertedAmount).toBe(1_420_000);
    expect(result.exchangeRateId).toBeNull(); // no DB row used
  });

  it('does NOT consult fallbackService when DB has a row for asOfDate', async () => {
    const db = makeDb([{ id: 'db-rate', rate: '15500.00000000' }]);
    let fallbackCalled = false;
    const fallbackService = {
      getHistoricalRate: async () => {
        fallbackCalled = true;
        return { rate: '99999.00000000' };
      },
    };
    const result = await convertAmount(db, 100, 'USD', 'IDR', '2026-06-01', {
      fallbackService,
    });
    expect(fallbackCalled).toBe(false);
    expect(result.convertedAmount).toBe(1_550_000);
    expect(result.exchangeRateId).toBe('db-rate');
  });

  it('throws FX_RATE_MISSING when fallbackService also returns null', async () => {
    const db = makeDb([]);
    const fallbackService = { getHistoricalRate: async () => null };
    await expect(
      convertAmount(db, 100, 'USD', 'IDR', '2019-03-01', { fallbackService }),
    ).rejects.toBeInstanceOf(StructuredHttpException);
  });

  it('fallbackService is consulted only after allowFallback (DB-oldest) also misses', async () => {
    // Both DB lookups miss; fallbackService provides the rate.
    const db = makeDbWithFallback([], []);
    const fallbackService = {
      getHistoricalRate: async () => ({ rate: '14200.00000000' }),
    };
    const result = await convertAmount(db, 100, 'USD', 'IDR', '2019-03-01', {
      allowFallback: true,
      fallbackService,
    });
    expect(result.convertedAmount).toBe(1_420_000);
    expect(result.exchangeRateId).toBeNull();
  });
});

describe('convertAmount — missing rate → structured error', () => {
  it('throws StructuredHttpException with REIMB_FX_RATE_MISSING when no row found', async () => {
    const db = makeDb([]); // empty result
    await expect(convertAmount(db, 100, 'USD', 'IDR', '2026-01-15')).rejects.toBeInstanceOf(
      StructuredHttpException,
    );
  });

  it('carries the correct error code', async () => {
    const db = makeDb([]);
    let thrown: StructuredHttpException | null = null;
    try {
      await convertAmount(db, 100, 'USD', 'IDR', '2026-01-15');
    } catch (e) {
      thrown = e as StructuredHttpException;
    }
    expect(thrown).not.toBeNull();
    expect(thrown!.code).toBe(REIMB_ERROR_CODES.FX_RATE_MISSING);
  });

  it('params contain fromCurrency, toCurrency, asOfDate', async () => {
    const db = makeDb([]);
    let thrown: StructuredHttpException | null = null;
    try {
      await convertAmount(db, 50, 'USD', 'VND', '2025-12-01');
    } catch (e) {
      thrown = e as StructuredHttpException;
    }
    expect(thrown?.params).toMatchObject({
      fromCurrency: 'USD',
      toCurrency: 'VND',
      asOfDate: '2025-12-01',
    });
  });
});

// ─── REIMBURSEMENT_CURRENCIES contract ───────────────────────────────────────

describe('REIMBURSEMENT_CURRENCIES', () => {
  it('includes IDR, USD, VND', () => {
    expect(REIMBURSEMENT_CURRENCIES).toContain('IDR');
    expect(REIMBURSEMENT_CURRENCIES).toContain('USD');
    expect(REIMBURSEMENT_CURRENCIES).toContain('VND');
  });

  it('has exactly three currencies for HR-13 scope', () => {
    expect(REIMBURSEMENT_CURRENCIES).toHaveLength(3);
  });
});
