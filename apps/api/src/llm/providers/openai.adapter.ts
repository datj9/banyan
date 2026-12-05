import { createOpenAI } from '@ai-sdk/openai';
import type { LlmProviderAdapter, ResolvedLlmConfig } from './provider.types';

/**
 * Build an OpenAI-compatible adapter. When `config.baseUrl` is provided it
 * targets a custom endpoint (LiteLLM, Azure OpenAI, OpenRouter, local models).
 * Without a baseUrl it targets the standard OpenAI API.
 *
 * Model construction difference:
 * - No baseUrl  (real OpenAI): use `openai(modelId)` which resolves to the
 *   Responses API (`/v1/responses`). This is preferred against real OpenAI in
 *   @ai-sdk/openai v3.
 * - With baseUrl (custom gateway): use `openai.chat(modelId)` which always
 *   resolves to Chat Completions (`/v1/chat/completions`). Generic gateways
 *   (LiteLLM, OpenRouter, 9router, etc.) implement Chat Completions only —
 *   they do NOT implement the Responses API, so the default callable would
 *   fail with "could not parse the response".
 */
export function createOpenAiAdapter(config: ResolvedLlmConfig): LlmProviderAdapter {
  const openai = createOpenAI({
    apiKey: config.apiKey,
    ...(config.baseUrl ? { baseURL: config.baseUrl } : {}),
  });
  return {
    createModel: (modelId: string) =>
      config.baseUrl
        ? openai.chat(modelId) // gateway: Chat Completions only
        : openai(modelId), // real OpenAI: Responses API (v3 default)
  };
}
