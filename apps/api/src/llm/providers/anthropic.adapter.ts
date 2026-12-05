import { createAnthropic } from '@ai-sdk/anthropic';
import type { LanguageModel } from 'ai';
import type { LlmProviderAdapter, ResolvedLlmConfig } from './provider.types';

/**
 * Build an Anthropic-compatible adapter. When `config.baseUrl` is provided it
 * targets a custom endpoint (proxy, Bedrock bridge, etc.). Without a baseUrl
 * it targets the standard Anthropic API.
 *
 * NOTE: @ai-sdk/anthropic v1 returns LanguageModelV1 from its provider call,
 * which is the v1 protocol interface. The ai package's LanguageModel union
 * includes v1 at runtime even if the TypeScript declaration is narrower for
 * strict v2/v3 only — cast is safe for runtime usage.
 */
export function createAnthropicAdapter(config: ResolvedLlmConfig): LlmProviderAdapter {
  const anthropic = createAnthropic({
    apiKey: config.apiKey,
    ...(config.baseUrl ? { baseURL: config.baseUrl } : {}),
  });
  return {
    // TODO: remove this cast when @ai-sdk/anthropic is upgraded to ≥2.x
    // (v1 LanguageModelV1 ↔ v3 protocol mismatch)
    createModel: (modelId: string) => anthropic(modelId) as unknown as LanguageModel,
  };
}
