import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { FxRateFallbackService } from '@/hr/fx-converter';

const CACHE_TTL_MS = 15 * 60 * 1000;
const PROVIDER_TIMEOUT_MS = 3000;
const OXR_HISTORICAL_URL = 'https://openexchangerates.org/api/historical';
const OXR_LATEST_URL = 'https://openexchangerates.org/api/latest.json';

interface OxrResponse {
  base?: string;
  rates?: Record<string, number>;
  error?: boolean;
  status?: number;
  message?: string;
}

interface CachedRate {
  rate: string;
  fetchedAt: Date;
}

/**
 * OpenExchangeRates historical-rate fallback for {@link convertAmount}.
 *
 * Used as the last-resort lookup when the local `exchange_rates` table has no
 * row for a given (from, to, asOfDate) tuple — e.g. for claims dated before
 * the admin-seeded rate set. Returns `null` on any failure so the converter
 * can throw a clean `FX_RATE_MISSING` to the user instead of leaking
 * implementation errors.
 *
 * OXR free plan only supports USD-base, so cross-rates (e.g. VND→IDR) are
 * derived via two queries against the same dated payload: `rate(A→B) =
 * rates[B] / rates[A]`. We cache the per-day USD-base payload to amortise.
 */
@Injectable()
export class OpenExchangeRatesFxService implements FxRateFallbackService {
  private readonly logger = new Logger(OpenExchangeRatesFxService.name);
  private readonly appId: string | undefined;
  /** Cache keyed by `${asOfDate}:${fromCcy}:${toCcy}`. 15-min TTL. */
  private readonly cache = new Map<string, CachedRate>();
  /** Per-day rates payload cache (USD-base), keyed by `asOfDate` ('latest' for today). */
  private readonly payloadCache = new Map<
    string,
    { rates: Record<string, number>; fetchedAt: Date }
  >();

  constructor(@Inject(ConfigService) private readonly config: ConfigService) {
    const key = this.config.get<string>('OPENEXCHANGERATES_APP_ID');
    this.appId = key && key.trim().length > 0 ? key : undefined;
    if (!this.appId) {
      this.logger.warn(
        'OPENEXCHANGERATES_APP_ID not set — OXR fallback disabled (FX_RATE_MISSING will surface)',
      );
    }
  }

  async getHistoricalRate(
    fromCcy: string,
    toCcy: string,
    asOfDate: string,
  ): Promise<{ rate: string } | null> {
    if (!this.appId) return null;

    const from = fromCcy.toUpperCase();
    const to = toCcy.toUpperCase();
    if (from === to) return { rate: '1.00000000' };

    const cacheKey = `${asOfDate}:${from}:${to}`;
    const cached = this.cache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt.getTime() < CACHE_TTL_MS) {
      return { rate: cached.rate };
    }

    const payload = await this.fetchPayload(asOfDate);
    if (!payload) return null;

    const fromRate = from === 'USD' ? 1 : payload[from];
    const toRate = to === 'USD' ? 1 : payload[to];
    if (
      fromRate === undefined ||
      toRate === undefined ||
      !Number.isFinite(fromRate) ||
      fromRate <= 0 ||
      !Number.isFinite(toRate) ||
      toRate <= 0
    ) {
      this.logger.warn(`[oxr] missing rate for ${from} or ${to} on ${asOfDate}`);
      return null;
    }

    // USD-base → cross rate
    const rateNum = toRate / fromRate;
    if (!Number.isFinite(rateNum) || rateNum <= 0) return null;

    // numeric(18,8) — 8 decimal places matches the exchange_rates column scale
    const rateStr = rateNum.toFixed(8);
    this.cache.set(cacheKey, { rate: rateStr, fetchedAt: new Date() });
    return { rate: rateStr };
  }

  private async fetchPayload(asOfDate: string): Promise<Record<string, number> | null> {
    const cached = this.payloadCache.get(asOfDate);
    if (cached && Date.now() - cached.fetchedAt.getTime() < CACHE_TTL_MS) {
      return cached.rates;
    }

    const url = this.buildUrl(asOfDate);
    const response = await this.withTimeout(
      fetch(url).then((res) => {
        if (!res.ok) return null;
        return res.json() as Promise<OxrResponse>;
      }),
    );
    if (!response || response.error || !response.rates) {
      this.logger.warn(
        `[oxr] historical fetch failed for ${asOfDate}` +
          (response?.message ? `: ${response.message}` : ''),
      );
      return null;
    }

    this.payloadCache.set(asOfDate, { rates: response.rates, fetchedAt: new Date() });
    return response.rates;
  }

  private buildUrl(asOfDate: string): string {
    const today = new Date().toISOString().slice(0, 10);
    if (asOfDate >= today) {
      return `${OXR_LATEST_URL}?app_id=${encodeURIComponent(this.appId!)}`;
    }
    return `${OXR_HISTORICAL_URL}/${encodeURIComponent(asOfDate)}.json?app_id=${encodeURIComponent(this.appId!)}`;
  }

  private async withTimeout<T>(promise: Promise<T>): Promise<T | null> {
    let timeoutId: ReturnType<typeof setTimeout>;
    const timer = new Promise<null>((resolve) => {
      timeoutId = setTimeout(() => resolve(null), PROVIDER_TIMEOUT_MS);
    });
    try {
      const result = await Promise.race([promise, timer]);
      clearTimeout(timeoutId!);
      return result;
    } catch {
      clearTimeout(timeoutId!);
      return null;
    }
  }
}
