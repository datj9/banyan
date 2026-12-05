import { describe, it, expect } from 'vitest';
import { priceFor, knownModelIds } from '@/llm/llm-pricing';

describe('priceFor', () => {
  it('charges 0 cents for a zero-token call (rounded up still 0)', () => {
    expect(priceFor('gemini-3-flash-preview', { inputTokens: 0, outputTokens: 0 })).toBe(0);
  });

  it('rounds up partial-cent costs so tiny calls always cost ≥1¢', () => {
    // 1 input token × $0.3/1M = $0.0000003 → ceil to 1 cent (well, that's $0.00000003)
    // Actually: 1e-6 cents → ceil(1e-6 * 100) cents = ceil(1e-4) = 1 cent? No:
    //   ceil(0.00000003 * 100) = ceil(0.000000003) = 1 (Math.ceil of any positive < 1 is 1)
    // We want to verify this rounding behaviour — non-zero cost always >= 1 cent.
    const cost = priceFor('gemini-3-flash-preview', { inputTokens: 1, outputTokens: 0 });
    expect(cost).toBeGreaterThanOrEqual(1);
  });

  it('computes Gemini 3 Flash cost (input $0.30 / output $1.20 per 1M)', () => {
    // 100k input + 50k output = 100_000 * 0.3 + 50_000 * 1.2 / 1M = $0.03 + $0.06 = $0.09 = 9¢
    const cost = priceFor('gemini-3-flash-preview', {
      inputTokens: 100_000,
      outputTokens: 50_000,
    });
    expect(cost).toBe(9);
  });

  it('computes Gemini 3 Flash Lite cost (cheaper than Flash)', () => {
    const flashCost = priceFor('gemini-3-flash-preview', {
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
    });
    const liteCost = priceFor('gemini-3-flash-lite-preview', {
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
    });
    expect(liteCost).toBeLessThan(flashCost);
  });

  it('computes Anthropic Claude cost (with OpenRouter surcharge)', () => {
    // Sonnet 4 with OR surcharge: $3.165 / $15.825 per 1M
    // 1M input + 1M output = $3.165 + $15.825 = $18.99 → 1899 cents
    const cost = priceFor('anthropic/claude-sonnet-4-20250514', {
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
    });
    expect(cost).toBe(1899);
  });

  it('falls back to a conservative (high) rate for unknown model ids', () => {
    // Unknown rate is 5/20 per 1M — higher than any known model so unknown
    // calls burn budget rather than silently slip through.
    const unknownCost = priceFor('definitely-not-a-real-model', {
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
    });
    const flashCost = priceFor('gemini-3-flash-preview', {
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
    });
    expect(unknownCost).toBeGreaterThan(flashCost);
  });

  it('clamps negative token counts to zero', () => {
    expect(priceFor('gemini-3-flash-preview', { inputTokens: -100, outputTokens: -50 })).toBe(0);
  });

  it('handles missing usage fields without crashing', () => {
    // Common when an SDK forgets to populate usage on streaming or cached calls.
    expect(
      priceFor('gemini-3-flash-preview', {
        inputTokens: undefined as unknown as number,
        outputTokens: undefined as unknown as number,
      }),
    ).toBe(0);
  });
});

describe('knownModelIds', () => {
  it('includes both Gemini Flash variants and the Anthropic rollback set', () => {
    const ids = knownModelIds();
    expect(ids).toContain('gemini-3-flash-preview');
    expect(ids).toContain('gemini-3-flash-lite-preview');
    expect(ids).toContain('anthropic/claude-sonnet-4-20250514');
    expect(ids).toContain('anthropic/claude-haiku-4-5');
  });
});
