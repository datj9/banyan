import { createGoogleGenerativeAI } from '@ai-sdk/google';
import type { LlmProviderAdapter, ResolvedLlmConfig } from './provider.types';

/** Build a Gemini adapter using the Google Generative AI SDK. */
export function createGeminiAdapter(config: ResolvedLlmConfig): LlmProviderAdapter {
  const google = createGoogleGenerativeAI({
    apiKey: config.apiKey,
    ...(config.baseUrl ? { baseURL: config.baseUrl } : {}),
  });
  return {
    createModel: (modelId: string) => google(modelId),
  };
}
