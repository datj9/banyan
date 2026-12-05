/**
 * Pure FX conversion helpers (HR-13).
 *
 * Conversion math uses integer-domain BigInt arithmetic to avoid IEEE 754
 * rounding errors. The `rate` column is numeric(18,8) in Postgres — parsed as
 * scaled integer ×10^8. The amount is scaled ×10^2 so 2-decimal currencies
 * like USD preserve cents end-to-end. Product is rounded half-up back to the
 * cents domain and returned as a JS number with at most 2 fractional digits.
 *
 * Example (fractional amount): amount=193.85, rate="15500.00000000"
 *   scaledAmount = 19_385n                (×10^2)
 *   scaledRate   = 1_550_000_000_000n     (×10^8)
 *   product      = 30_046_750_000_000_000n
 *   ÷ rate scale → 300_467_500n           (cents)
 *   result       = 3_004_675.00
 *
 * Example (integer amount + fractional rate): amount=999_999_999,
 * rate="0.63291139" → result = 632_911_389.37 (true value 632_911_389.367…,
 * rounded half-up to cents).
 */

import { HttpStatus } from '@nestjs/common';
import { lte, desc, asc, and, eq } from 'drizzle-orm';
import { exchangeRates } from '@/db/schema';
import { StructuredHttpException } from '@/common/errors/structured-http.exception';
import { REIMB_ERROR_CODES } from '@/common/errors/reimbursement-error-codes';

/** Currencies supported by the multi-currency reimbursement feature. */
export const REIMBURSEMENT_CURRENCIES = ['IDR', 'USD', 'VND'] as const;
export type ReimbursementCurrency = (typeof REIMBURSEMENT_CURRENCIES)[number];

/** Map country code → home currency (HR-13 scope: ID and VN). */
const COUNTRY_HOME_CURRENCY: Readonly<Record<string, ReimbursementCurrency>> = {
  ID: 'IDR',
  VN: 'VND',
};

/**
 * Derive the employee's home currency from their country code.
 *
 * Returns `null` when the country code is not in the known set so callers
 * can surface a `REIMB_HOME_CURRENCY_UNRESOLVED` error rather than silently
 * defaulting to IDR (which would produce wrong financial data for employees
 * in countries we have not configured).
 */
export function homeCurrency(countryCode: string): ReimbursementCurrency | null {
  return COUNTRY_HOME_CURRENCY[countryCode] ?? null;
}

/** @internal — 8-decimal-place scale factor matching numeric(18,8) in Postgres. */
const RATE_SCALE = 100_000_000n;
/** @internal — 2-decimal-place scale factor for the amount domain. */
const AMOUNT_SCALE = 100n;

/**
 * Parse a Postgres numeric(18,8) string into its integer representation
 * (i.e. multiply by 10^8 and truncate, discarding any trailing digits beyond
 * 8 decimal places — which the DB already constrains).
 */
function parseRateToScaledBigInt(rateStr: string): bigint {
  const [intPart = '0', fracPart = ''] = rateStr.split('.');
  // Pad or truncate fraction to exactly 8 digits.
  const frac8 = fracPart.slice(0, 8).padEnd(8, '0');
  return BigInt(intPart) * RATE_SCALE + BigInt(frac8);
}

/**
 * Multiply `amount` by `rate` using integer-domain arithmetic and return a
 * 2-decimal JS number. Uses half-up rounding (round 0.5 away from zero).
 *
 * Both sides are scaled into integer space: `amount × 100`, `rate × 10^8`.
 * After multiplication we divide by 10^8 (rate scale) so the result remains
 * in cents domain (×100), then divide by 100 when returning to get a JS
 * number with at most 2 fractional digits. This means USD cents (and any
 * other 2-decimal currency) are preserved end-to-end; IDR/VND callers
 * receive whole-number values regardless.
 */
export function multiplyByRate(amount: number, rateStr: string): number {
  const scaledRate = parseRateToScaledBigInt(rateStr);
  // Math.round handles floats coming from parseFloat() of numeric columns;
  // intentional half-up to integer cents before BigInt promotion.
  const scaledAmount = BigInt(Math.round(amount * 100));
  const product = scaledAmount * scaledRate;
  // Half-up: add RATE_SCALE/2 before integer division by RATE_SCALE.
  // Result is still in cents domain (×100).
  const rounded = (product + RATE_SCALE / 2n) / RATE_SCALE;
  return Number(rounded) / Number(AMOUNT_SCALE);
}

/** Typed Drizzle DB subset needed by the converter — avoids importing the full Db type. */
export interface FxDb {
  select: () => {
    from: (table: typeof exchangeRates) => {
      where: (condition: ReturnType<typeof and>) => {
        orderBy: (order: ReturnType<typeof desc> | ReturnType<typeof asc>) => {
          limit: (n: number) => Promise<Array<{ id: string; rate: string }>>;
        };
      };
    };
  };
}

export interface FxResult {
  convertedAmount: number;
  exchangeRateId: string | null;
}

/**
 * Live-rate provider used as a last-resort fallback when the DB has no row
 * for a (from, to, asOfDate) tuple. Implementations should return `null` on
 * any failure (network, missing key, unsupported currency) so the converter
 * can surface a clean `FX_RATE_MISSING` to the caller instead of leaking
 * implementation-specific errors.
 */
export interface FxRateFallbackService {
  getHistoricalRate(
    fromCcy: string,
    toCcy: string,
    asOfDate: string,
  ): Promise<{ rate: string } | null>;
}

/** Options for {@link convertAmount}. */
export interface ConvertAmountOptions {
  /**
   * When `true`, fall back to the OLDEST rate for the pair if no rate exists
   * on/before `asOfDate`. Intended for non-financial uses (e.g. workflow-
   * routing comparisons of historical claims) where surfacing an approximate
   * rate is preferable to throwing.
   *
   * Defaults to `false`. Financial callers (reimbursement payout, travel
   * expense persistence) MUST leave this off — extrapolating a recently-
   * seeded rate to an old claim date silently produces wrong money.
   */
  allowFallback?: boolean;

  /**
   * When provided, queried after both the on-date and oldest-row DB lookups
   * miss. Lets us substitute a historical live rate (e.g. OpenExchangeRates'
   * /historical/{date}.json) so a pre-seed-era claim date still gets a
   * date-correct rate instead of `FX_RATE_MISSING`. Returns the converter's
   * usual `FxResult` with `exchangeRateId: null` — i.e. no DB row was
   * touched; the live rate is consumed in-memory only.
   */
  fallbackService?: FxRateFallbackService;
}

/**
 * Look up the most-recent exchange rate on or before `asOfDate` and apply it.
 *
 * Same-currency conversion (fromCcy === toCcy) always returns rate=1 and
 * exchangeRateId=null without a DB query.
 *
 * Throws `StructuredHttpException` with `REIMB_FX_RATE_MISSING` when no row
 * is found for the pair on/before `asOfDate`. With `allowFallback: true`,
 * the converter retries with the oldest available rate before throwing;
 * the exception then fires only when no rate exists for the pair at all.
 */
export async function convertAmount(
  db: FxDb,
  amount: number,
  fromCcy: string,
  toCcy: string,
  asOfDate: string,
  options: ConvertAmountOptions = {},
): Promise<FxResult> {
  if (fromCcy === toCcy) {
    return { convertedAmount: amount, exchangeRateId: null };
  }

  const rows = await db
    .select()
    .from(exchangeRates)
    .where(
      and(
        eq(exchangeRates.fromCurrency, fromCcy),
        eq(exchangeRates.toCurrency, toCcy),
        lte(exchangeRates.effectiveDate, asOfDate),
      ),
    )
    .orderBy(desc(exchangeRates.effectiveDate))
    .limit(1);

  let rateRow = rows[0];
  let fallbackAttempted = false;

  if (!rateRow && options.allowFallback) {
    fallbackAttempted = true;
    const fallbackRows = await db
      .select()
      .from(exchangeRates)
      .where(and(eq(exchangeRates.fromCurrency, fromCcy), eq(exchangeRates.toCurrency, toCcy)))
      .orderBy(asc(exchangeRates.effectiveDate))
      .limit(1);

    rateRow = fallbackRows[0];
  }

  // Last-resort live-rate lookup: lets us serve a date-correct historical
  // rate when the DB has no row for the pair at all. Only consulted when both
  // DB paths have missed; never writes to the DB.
  if (!rateRow && options.fallbackService) {
    const liveRate = await options.fallbackService.getHistoricalRate(fromCcy, toCcy, asOfDate);
    if (liveRate) {
      return {
        convertedAmount: multiplyByRate(amount, liveRate.rate),
        exchangeRateId: null,
      };
    }
  }

  if (!rateRow) {
    throw new StructuredHttpException({
      status: HttpStatus.UNPROCESSABLE_ENTITY,
      error: 'Unprocessable Entity',
      message: fallbackAttempted
        ? `No exchange rate found for ${fromCcy}→${toCcy}. Ask an HR admin to add a rate.`
        : `No exchange rate found for ${fromCcy}→${toCcy} on or before ${asOfDate}. Ask an HR admin to add a rate.`,
      code: REIMB_ERROR_CODES.FX_RATE_MISSING,
      params: { fromCurrency: fromCcy, toCurrency: toCcy, asOfDate },
    });
  }

  const convertedAmount = multiplyByRate(amount, rateRow.rate);
  return { convertedAmount, exchangeRateId: rateRow.id };
}
