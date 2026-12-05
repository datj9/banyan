/**
 * Unit tests for OpenExchangeRatesFxService — the historical-rate fallback
 * used when convertAmount() has no DB row for a (from, to, asOfDate) tuple.
 *
 * Tests cover:
 * - Identity short-circuit (from === to)
 * - USD-base direct lookup (USD → IDR, IDR → USD via reciprocal)
 * - USD-base cross rate (VND → IDR via rates[IDR] / rates[VND])
 * - Cache hit avoids duplicate fetch
 * - Missing app_id → graceful null
 * - HTTP failure / error payload → null
 * - Missing currency in payload → null
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OpenExchangeRatesFxService } from '@/hr/openexchangerates-fx.service';

function makeService(appId: string | undefined): OpenExchangeRatesFxService {
  // ConfigService stub: only `get('OPENEXCHANGERATES_APP_ID')` is consulted
  // by the constructor; everything else is unused.
  const config = {
    get: (_k: string) => appId,
  } as unknown as import('@nestjs/config').ConfigService;
  return new OpenExchangeRatesFxService(config);
}

function mockFetchOnce(body: unknown, ok = true) {
  const fetchMock = vi.fn().mockResolvedValueOnce({
    ok,
    json: async () => body,
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeEach(() => {
  vi.unstubAllGlobals();
});

describe('OpenExchangeRatesFxService', () => {
  it('returns null when OPENEXCHANGERATES_APP_ID is unset (graceful no-op)', async () => {
    const svc = makeService(undefined);
    const result = await svc.getHistoricalRate('USD', 'IDR', '2019-03-01');
    expect(result).toBeNull();
  });

  it('returns rate=1 for same-currency lookups without hitting fetch', async () => {
    const svc = makeService('test-key');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const result = await svc.getHistoricalRate('USD', 'USD', '2019-03-01');
    expect(result).toEqual({ rate: '1.00000000' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('USD→IDR: returns rates[IDR] directly', async () => {
    const svc = makeService('test-key');
    const fetchMock = mockFetchOnce({
      base: 'USD',
      rates: { IDR: 14200, VND: 23000, EUR: 0.89 },
    });
    const result = await svc.getHistoricalRate('USD', 'IDR', '2019-03-01');
    expect(result).toEqual({ rate: '14200.00000000' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const calledUrl = (fetchMock.mock.calls[0]?.[0] ?? '').toString();
    expect(calledUrl).toContain('/historical/2019-03-01.json');
    expect(calledUrl).toContain('app_id=test-key');
  });

  it('IDR→USD: returns 1/rates[IDR]', async () => {
    const svc = makeService('test-key');
    mockFetchOnce({ rates: { IDR: 14200 } });
    const result = await svc.getHistoricalRate('IDR', 'USD', '2019-03-01');
    expect(result).not.toBeNull();
    // 1 / 14200 = 0.00007042... → 8dp → "0.00007042"
    expect(result!.rate).toBe('0.00007042');
  });

  it('VND→IDR (cross rate via USD base): rates[IDR] / rates[VND]', async () => {
    const svc = makeService('test-key');
    mockFetchOnce({ rates: { IDR: 14200, VND: 23000 } });
    const result = await svc.getHistoricalRate('VND', 'IDR', '2019-03-01');
    // 14200 / 23000 = 0.61739130...
    expect(result!.rate).toBe('0.61739130');
  });

  it('caches the per-day payload across pair lookups', async () => {
    const svc = makeService('test-key');
    const fetchMock = mockFetchOnce({ rates: { IDR: 14200, VND: 23000 } });
    await svc.getHistoricalRate('USD', 'IDR', '2019-03-01');
    await svc.getHistoricalRate('USD', 'VND', '2019-03-01');
    // Second pair on the same date reuses the cached payload — no new fetch.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returns null when the response is not ok', async () => {
    const svc = makeService('test-key');
    mockFetchOnce({ error: true, message: 'invalid_app_id' }, /*ok*/ false);
    const result = await svc.getHistoricalRate('USD', 'IDR', '2019-03-01');
    expect(result).toBeNull();
  });

  it('returns null when the payload has an error field', async () => {
    const svc = makeService('test-key');
    mockFetchOnce({ error: true, message: 'rate_limit' });
    const result = await svc.getHistoricalRate('USD', 'IDR', '2019-03-01');
    expect(result).toBeNull();
  });

  it('returns null when the requested currency is absent from the payload', async () => {
    const svc = makeService('test-key');
    mockFetchOnce({ rates: { IDR: 14200 } }); // no VND
    const result = await svc.getHistoricalRate('USD', 'VND', '2019-03-01');
    expect(result).toBeNull();
  });
});
