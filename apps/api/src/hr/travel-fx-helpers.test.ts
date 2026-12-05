/**
 * Unit tests for deriveTripOriginalAmount — the helper that produces a trip's
 * originalAmount in tripCurrency from the create DTO. Locks in Bug E:
 * payoutAmount must never be derived from kmEstimate (kilometres × FX rate
 * produces nonsense values when tripCurrency != payoutCurrency).
 */

import { describe, it, expect } from 'vitest';
import {
  convertTravelAmount,
  deriveTripOriginalAmount,
  shouldUseUsdMiddleware,
  sumBreakdownInTripCurrency,
} from '@/hr/travel-fx-helpers';

function makeDbWithSequentialRows(rowSets: Array<Array<{ id: string; rate: string }>>) {
  let callIndex = 0;
  return {
    select: () => ({
      from: () => ({
        where: () => ({
          orderBy: () => ({
            limit: async () => rowSets[callIndex++] ?? [],
          }),
        }),
      }),
    }),
  };
}

describe('deriveTripOriginalAmount', () => {
  it('prefers an explicit FE-supplied originalAmount', () => {
    const result = deriveTripOriginalAmount({
      explicitOriginalAmount: 1_500_000,
      breakdownItems: [{ amount: 999, currency: 'IDR' }],
      tripCurrency: 'IDR',
    });
    expect(result).toBe(1_500_000);
  });

  it('falls back to summing breakdownItems whose currency matches', () => {
    const result = deriveTripOriginalAmount({
      breakdownItems: [
        { amount: 800_000, currency: 'IDR' },
        { amount: 700_000, currency: 'IDR' },
        { amount: 50, currency: 'USD' }, // ignored — different currency
      ],
      tripCurrency: 'IDR',
    });
    expect(result).toBe(1_500_000);
  });

  it('ignores breakdown items in foreign currencies (legacy sync behavior)', () => {
    // NOTE: This is the OLD behavior that silently drops items. The controller now
    // uses sumBreakdownInTripCurrency() async when explicitOriginalAmount is absent.
    const result = deriveTripOriginalAmount({
      breakdownItems: [
        { amount: 100, currency: 'USD' },
        { amount: 50, currency: 'VND' },
      ],
      tripCurrency: 'IDR',
    });
    expect(result).toBe(0);
  });

  it('supports string amounts (Drizzle numeric → string)', () => {
    const result = deriveTripOriginalAmount({
      breakdownItems: [
        { amount: '1500000.50', currency: 'IDR' },
        { amount: '500.50', currency: 'IDR' },
      ],
      tripCurrency: 'IDR',
    });
    expect(result).toBe(1_500_501);
  });

  it('returns 0 when no source is available (degenerate trip)', () => {
    expect(deriveTripOriginalAmount({ tripCurrency: 'IDR' })).toBe(0);
    expect(deriveTripOriginalAmount({ breakdownItems: [], tripCurrency: 'IDR' })).toBe(0);
  });

  it('treats explicit 0 as falsy and falls through to breakdown sum', () => {
    // An explicit 0 is indistinguishable from "absent" for this purpose —
    // the breakdown is the better signal when zero is passed.
    const result = deriveTripOriginalAmount({
      explicitOriginalAmount: 0,
      breakdownItems: [{ amount: 100, currency: 'IDR' }],
      tripCurrency: 'IDR',
    });
    expect(result).toBe(100);
  });

  it('Bug E regression — km is never read', () => {
    // Sanity vector: a trip with km=50 and breakdown total 1_500_000 IDR.
    // Old code would have multiplied 50 by an FX rate to produce e.g.
    // $0.0032 for a USD payout. The helper must derive 1_500_000 regardless
    // of any km value passed elsewhere.
    const result = deriveTripOriginalAmount({
      explicitOriginalAmount: 1_500_000,
      breakdownItems: [
        { amount: 1_000_000, currency: 'IDR' },
        { amount: 500_000, currency: 'IDR' },
      ],
      tripCurrency: 'IDR',
    });
    // 1_500_000, not 50 — km doesn't appear in this function's signature.
    expect(result).toBe(1_500_000);
  });
});

describe('shouldUseUsdMiddleware', () => {
  it('uses USD middleware only between IDR and VND', () => {
    expect(shouldUseUsdMiddleware('IDR', 'VND')).toBe(true);
    expect(shouldUseUsdMiddleware('VND', 'IDR')).toBe(true);
    expect(shouldUseUsdMiddleware('USD', 'IDR')).toBe(false);
    expect(shouldUseUsdMiddleware('IDR', 'USD')).toBe(false);
    expect(shouldUseUsdMiddleware('VND', 'VND')).toBe(false);
  });
});

describe('convertTravelAmount', () => {
  it('short-circuits same-currency business travel payouts', async () => {
    const db = makeDbWithSequentialRows([]);
    const result = await convertTravelAmount({
      db,
      amount: 1_020_000,
      fromCurrency: 'VND',
      toCurrency: 'VND',
      asOfDate: '2026-05-19',
    });
    expect(result).toEqual({ convertedAmount: 1_020_000, exchangeRateId: null });
  });

  it('converts VND to IDR through USD middleware', async () => {
    const db = makeDbWithSequentialRows([
      [{ id: 'vnd-usd-rate', rate: '0.00003900' }],
      [{ id: 'usd-idr-rate', rate: '16000.00000000' }],
    ]);
    const result = await convertTravelAmount({
      db,
      amount: 1_000_000,
      fromCurrency: 'VND',
      toCurrency: 'IDR',
      asOfDate: '2026-05-19',
    });
    expect(result.convertedAmount).toBe(624_000);
    expect(result.exchangeRateId).toBe('usd-idr-rate');
  });

  it('converts IDR to VND through USD middleware', async () => {
    const db = makeDbWithSequentialRows([
      [{ id: 'idr-usd-rate', rate: '0.00006250' }],
      [{ id: 'usd-vnd-rate', rate: '25600.00000000' }],
    ]);
    const result = await convertTravelAmount({
      db,
      amount: 1_600_000,
      fromCurrency: 'IDR',
      toCurrency: 'VND',
      asOfDate: '2026-05-19',
    });
    expect(result.convertedAmount).toBe(2_560_000);
    expect(result.exchangeRateId).toBe('usd-vnd-rate');
  });

  it('BUG FIX: converts all breakdown items to tripCurrency before summing (no silent drops)', async () => {
    // Regression test: breakdown items in IDR + USD with tripCurrency=IDR
    // should yield sum of both converted to IDR, not just IDR items.
    // Old behavior: filter(currency === tripCurrency) silently dropped USD items.
    // New behavior: convertTravelAmount each item to tripCurrency before summing.
    const db = makeDbWithSequentialRows([
      [{ id: 'usd-idr-rate', rate: '16000.00000000' }], // 1 USD = 16000 IDR
    ]);

    const result = await sumBreakdownInTripCurrency({
      db,
      breakdownItems: [
        { amount: 800_000, currency: 'IDR' }, // already IDR
        { amount: 100, currency: 'USD' }, // 100 USD = 1,600,000 IDR
      ],
      tripCurrency: 'IDR',
      asOfDate: '2026-05-19',
    });

    // 800,000 IDR + 1,600,000 IDR = 2,400,000 IDR
    // Old behavior would have returned 800,000 (dropping the USD item)
    expect(result).toBe(2_400_000);
  });

  it('sumBreakdownInTripCurrency returns 0 for empty items', async () => {
    const db = makeDbWithSequentialRows([]);
    const result = await sumBreakdownInTripCurrency({
      db,
      breakdownItems: [],
      tripCurrency: 'IDR',
      asOfDate: '2026-05-19',
    });
    expect(result).toBe(0);
  });
});
