import type { LanguageModel } from 'ai';

/** The 5 wire-protocol / SDK families supported as provider kinds. */
export const LLM_PROVIDER_KINDS = [
  'gemini',
  'openai',
  'claude',
  'openai-compatible',
  'anthropic-compatible',
] as const;

export type LlmProviderKind = (typeof LLM_PROVIDER_KINDS)[number];

/** Compatible kinds require a `baseUrl` because there is no official default endpoint. */
export const COMPATIBLE_KINDS: ReadonlySet<LlmProviderKind> = new Set([
  'openai-compatible',
  'anthropic-compatible',
]);

/** Decrypted runtime config passed to an adapter factory. */
export interface ResolvedLlmConfig {
  apiKey: string;
  baseUrl?: string;
}

/** Strategy interface — each adapter family implements this. */
export interface LlmProviderAdapter {
  createModel(modelId: string): LanguageModel;
}
