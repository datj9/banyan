import { createGeminiAdapter } from './gemini.adapter';
import { createOpenAiAdapter } from './openai.adapter';
import { createAnthropicAdapter } from './anthropic.adapter';
import type { LlmProviderAdapter, LlmProviderKind, ResolvedLlmConfig } from './provider.types';

type AdapterFactory = (config: ResolvedLlmConfig) => LlmProviderAdapter;

/**
 * Registry mapping each provider kind to its adapter factory function.
 * Adding a 6th provider = one new entry here, zero changes in LlmService (OCP).
 */
const ADAPTER_REGISTRY: Record<LlmProviderKind, AdapterFactory> = {
  gemini: createGeminiAdapter,
  openai: createOpenAiAdapter,
  claude: createAnthropicAdapter,
  'openai-compatible': createOpenAiAdapter,
  'anthropic-compatible': createAnthropicAdapter,
};

/**
 * Instantiate the adapter for the given provider kind with the supplied config.
 * Throws a clear error if an unknown kind is passed (defensive guard against
 * stale DB values or misconfiguration).
 */
export function createAdapter(
  kind: LlmProviderKind,
  config: ResolvedLlmConfig,
): LlmProviderAdapter {
  const factory = ADAPTER_REGISTRY[kind];
  if (!factory) {
    throw new Error(
      `LLM provider kind '${kind}' is not registered. Valid kinds: ${Object.keys(ADAPTER_REGISTRY).join(', ')}`,
    );
  }
  return factory(config);
}
