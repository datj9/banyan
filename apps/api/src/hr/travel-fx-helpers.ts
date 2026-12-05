/**
 * Pure helpers used by the travel controller's FX flow. Lives in its own
 * module so the rules can be unit-tested without spinning up a Nest module
 * or a transactional DB stub.
 */

import type { FxDb, FxRateFallbackService, FxResult } from '@/hr/fx-converter';
import { convertAmount } from '@/hr/fx-converter';

export interface BreakdownItemLike {
  amount: number | string;
  currency: string;
}

/**
 * Derive a trip's `originalAmount` in `tripCurrency` from the create DTO.
 *
 * Source order — the FIRST that produces a positive value wins:
 *   1. `explicitOriginalAmount` (FE-supplied estimated total: per-diem +
 *      vehicle subtotals already shown to the user in the preview)
 *   2. Sum of `breakdownItems` whose `currency === tripCurrency`
 *   3. 0 (degenerate — caller's preview will all be 0, but the trip can
 *      still be created; e.g. when only a km estimate is captured)
 *
 * NEVER uses km. Multiplying kilometres by an FX rate was the prior bug —
 * it produced nonsense `payoutAmount` values whenever
 * `tripCurrency != payoutCurrency`.
 */
export function deriveTripOriginalAmount(args: {
  explicitOriginalAmount?: number;
  breakdownItems?: ReadonlyArray<BreakdownItemLike>;
  tripCurrency: string;
}): number {
  if (args.explicitOriginalAmount && args.explicitOriginalAmount > 0) {
    return args.explicitOriginalAmount;
  }
  if (!args.breakdownItems || args.breakdownItems.length === 0) return 0;
  return args.breakdownItems
    .filter((item) => item.currency === args.tripCurrency)
    .reduce((sum, item) => sum + Number(item.amount), 0);
}

export function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function shouldUseUsdMiddleware(fromCurrency: string, toCurrency: string): boolean {
  return (
    (fromCurrency === 'IDR' && toCurrency === 'VND') ||
    (fromCurrency === 'VND' && toCurrency === 'IDR')
  );
}

export async function convertTravelAmount(args: {
  db: FxDb;
  amount: number;
  fromCurrency: string;
  toCurrency: string;
  asOfDate: string;
  fallbackService?: FxRateFallbackService;
}): Promise<FxResult> {
  if (args.fromCurrency === args.toCurrency) {
    return { convertedAmount: args.amount, exchangeRateId: null };
  }

  if (!shouldUseUsdMiddleware(args.fromCurrency, args.toCurrency)) {
    return convertAmount(args.db, args.amount, args.fromCurrency, args.toCurrency, args.asOfDate, {
      fallbackService: args.fallbackService,
    });
  }

  const usdResult = await convertAmount(
    args.db,
    args.amount,
    args.fromCurrency,
    'USD',
    args.asOfDate,
    { fallbackService: args.fallbackService },
  );
  const targetResult = await convertAmount(
    args.db,
    usdResult.convertedAmount,
    'USD',
    args.toCurrency,
    args.asOfDate,
    { fallbackService: args.fallbackService },
  );

  return {
    convertedAmount: targetResult.convertedAmount,
    exchangeRateId: targetResult.exchangeRateId ?? usdResult.exchangeRateId,
  };
}

/**
 * Sums all breakdown items after converting each to tripCurrency.
 *
 * This fixes the bug where deriveTripOriginalAmount() silently filtered out
 * items whose currency !== tripCurrency, causing payoutAmount to under-report
 * for multi-currency trips.
 *
 * @returns Sum of all items converted to tripCurrency, or 0 if no items.
 */
export async function sumBreakdownInTripCurrency(args: {
  db: FxDb;
  breakdownItems: ReadonlyArray<BreakdownItemLike>;
  tripCurrency: string;
  asOfDate: string;
  fallbackService?: FxRateFallbackService;
}): Promise<number> {
  if (!args.breakdownItems || args.breakdownItems.length === 0) {
    return 0;
  }

  let sum = 0;
  for (const item of args.breakdownItems) {
    const result = await convertTravelAmount({
      db: args.db,
      amount: Number(item.amount),
      fromCurrency: item.currency,
      toCurrency: args.tripCurrency,
      asOfDate: args.asOfDate,
      fallbackService: args.fallbackService,
    });
    sum += result.convertedAmount;
  }

  return sum;
}
