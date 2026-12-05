// Static USD pricing table per (provider, modelId). Used by LlmBudgetService to
// turn `{ inputTokens, outputTokens }` from the Vercel AI SDK into a cost in
// integer cents.
//
// VERIFY RATES against the vendor pricing page before each release — preview
// model prices change without notice:
//   - Gemini:     https://ai.google.dev/pricing
//   - Anthropic:  https://www.anthropic.com/pricing (apply OpenRouter ~5.5% surcharge)
//
// All rates are USD per 1,000,000 tokens. Cost is rounded UP to the next cent
// so we never under-account a partial-cent call.

export interface ModelRate {
  inputUsdPer1M: number;
  outputUsdPer1M: number;
}

// Unknown-model fail-safe — picked to be higher than any known model so an
// unaccounted call burns budget rather than silently slipping through free.
const UNKNOWN_MODEL_RATE: ModelRate = { inputUsdPer1M: 5, outputUsdPer1M: 20 };

const RATES: Record<string, ModelRate> = {
  // ── Gemini (Google AI Studio direct) ────────────────────────────────────
  'gemini-3-flash-preview': { inputUsdPer1M: 0.3, outputUsdPer1M: 1.2 },
  'gemini-3-flash': { inputUsdPer1M: 0.3, outputUsdPer1M: 1.2 },
  'gemini-3-flash-lite-preview': { inputUsdPer1M: 0.075, outputUsdPer1M: 0.3 },
  'gemini-3-flash-lite': { inputUsdPer1M: 0.075, outputUsdPer1M: 0.3 },
  'gemini-3-pro-preview': { inputUsdPer1M: 1.25, outputUsdPer1M: 5 },
  'gemini-2.5-flash': { inputUsdPer1M: 0.3, outputUsdPer1M: 2.5 },
  'gemini-2.5-flash-lite': { inputUsdPer1M: 0.1, outputUsdPer1M: 0.4 },
  'gemini-2.5-pro': { inputUsdPer1M: 1.25, outputUsdPer1M: 10 },

  // ── Anthropic via OpenRouter (rollback path) ────────────────────────────
  // Base Anthropic rates with the ~5.5% OpenRouter surcharge folded in.
  'anthropic/claude-sonnet-4-20250514': { inputUsdPer1M: 3.165, outputUsdPer1M: 15.825 },
  'anthropic/claude-sonnet-4-5': { inputUsdPer1M: 3.165, outputUsdPer1M: 15.825 },
  'anthropic/claude-haiku-4-5': { inputUsdPer1M: 1.055, outputUsdPer1M: 5.275 },
  'anthropic/claude-opus-4-7': { inputUsdPer1M: 15.825, outputUsdPer1M: 79.125 },
};

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

// Cost in integer cents, rounded UP. Always non-negative even on a model the
// SDK returned with unusual usage shape (negatives clamped to zero).
export function priceFor(modelId: string, usage: TokenUsage): number {
  const rate = RATES[modelId] ?? UNKNOWN_MODEL_RATE;
  const inputTokens = Math.max(0, usage.inputTokens ?? 0);
  const outputTokens = Math.max(0, usage.outputTokens ?? 0);
  const usdCost =
    (inputTokens * rate.inputUsdPer1M) / 1_000_000 +
    (outputTokens * rate.outputUsdPer1M) / 1_000_000;
  return Math.ceil(usdCost * 100);
}

export function knownModelIds(): string[] {
  return Object.keys(RATES);
}
