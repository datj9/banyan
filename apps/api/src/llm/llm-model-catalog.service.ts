import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { generateText } from 'ai';
import { LlmConfigService } from '@/llm/llm-config.service';
import { createAdapter } from '@/llm/providers/provider.factory';
import {
  COMPATIBLE_KINDS,
  LLM_PROVIDER_KINDS,
  type LlmProviderKind,
} from '@/llm/providers/provider.types';

interface ProviderProbeInput {
  provider: LlmProviderKind;
  baseUrl?: string | null;
  apiKey?: string | null;
}

interface ModelProbeInput extends ProviderProbeInput {
  model: string;
}

interface ProbeConfig {
  provider: LlmProviderKind;
  baseUrl: string;
  apiKey: string;
}

const DEFAULT_BASE_URLS: Record<
  Exclude<LlmProviderKind, 'openai-compatible' | 'anthropic-compatible'>,
  string
> = {
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  openai: 'https://api.openai.com/v1',
  claude: 'https://api.anthropic.com/v1',
};

const MODEL_LIST_TIMEOUT_MS = 10_000;
const MODEL_CHECK_TIMEOUT_MS = 15_000;

@Injectable()
export class LlmModelCatalogService {
  constructor(private readonly llmConfig: LlmConfigService) {}

  async listModels(
    input: ProviderProbeInput,
  ): Promise<{ provider: LlmProviderKind; baseUrl: string; models: string[]; latencyMs: number }> {
    const config = await this.resolveProbeConfig(input);
    const startedAt = Date.now();
    const response = await this.fetchModels(config);
    return {
      provider: config.provider,
      baseUrl: config.baseUrl,
      models: response.models,
      latencyMs: Date.now() - startedAt,
    };
  }

  async checkProvider(input: ProviderProbeInput): Promise<{
    ok: true;
    provider: LlmProviderKind;
    baseUrl: string;
    modelCount: number;
    latencyMs: number;
  }> {
    const startedAt = Date.now();
    const result = await this.listModels(input);
    return {
      ok: true,
      provider: result.provider,
      baseUrl: result.baseUrl,
      modelCount: result.models.length,
      latencyMs: Date.now() - startedAt,
    };
  }

  async checkModel(input: ModelProbeInput): Promise<{
    ok: true;
    provider: LlmProviderKind;
    baseUrl: string;
    model: string;
    latencyMs: number;
  }> {
    if (!input.model.trim()) {
      throw new BadRequestException('model is required');
    }

    const config = await this.resolveProbeConfig(input);
    const adapter = createAdapter(config.provider, {
      apiKey: config.apiKey,
      baseUrl: config.baseUrl,
    });
    const model = adapter.createModel(input.model.trim());
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), MODEL_CHECK_TIMEOUT_MS);
    const startedAt = Date.now();

    try {
      await generateText({
        model,
        prompt: 'Reply with exactly: ok',
        maxOutputTokens: 4,
        abortSignal: controller.signal,
      });
      return {
        ok: true,
        provider: config.provider,
        baseUrl: config.baseUrl,
        model: input.model.trim(),
        latencyMs: Date.now() - startedAt,
      };
    } catch (err) {
      throw new ServiceUnavailableException(`Model check failed: ${formatError(err)}`);
    } finally {
      clearTimeout(timeout);
    }
  }

  private async resolveProbeConfig(input: ProviderProbeInput): Promise<ProbeConfig> {
    if (!LLM_PROVIDER_KINDS.includes(input.provider)) {
      throw new BadRequestException(`Unknown LLM provider kind: ${input.provider}`);
    }

    const active = await this.llmConfig.resolveActiveConfig();
    const fallbackBaseUrl = active.provider === input.provider ? active.baseUrl : undefined;
    const baseUrl = this.resolveBaseUrl(input.provider, input.baseUrl ?? fallbackBaseUrl);
    const apiKey = (input.apiKey || active.apiKey || '').trim();
    if (!apiKey) {
      throw new BadRequestException('apiKey is required to contact the provider');
    }

    return { provider: input.provider, baseUrl, apiKey };
  }

  private resolveBaseUrl(provider: LlmProviderKind, candidate?: string | null): string {
    const trimmed = candidate?.trim();
    if (trimmed) return trimTrailingSlash(trimmed);
    if (COMPATIBLE_KINDS.has(provider)) {
      throw new BadRequestException(`baseUrl is required for provider kind '${provider}'`);
    }
    return DEFAULT_BASE_URLS[provider as keyof typeof DEFAULT_BASE_URLS];
  }

  private async fetchModels(config: ProbeConfig): Promise<{ models: string[] }> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), MODEL_LIST_TIMEOUT_MS);

    try {
      const res = await fetch(modelListUrl(config), {
        method: 'GET',
        headers: modelListHeaders(config),
        signal: controller.signal,
      });
      const text = await res.text();
      const body = parseJsonObject(text);
      if (!res.ok) {
        throw new ServiceUnavailableException(
          `Provider model list failed with HTTP ${res.status}: ${extractErrorMessage(body) ?? res.statusText}`,
        );
      }

      const models = parseModelIds(config.provider, body);
      if (models.length === 0) {
        throw new ServiceUnavailableException('Provider returned no model IDs');
      }
      return { models };
    } catch (err) {
      if (err instanceof ServiceUnavailableException || err instanceof BadRequestException)
        throw err;
      throw new ServiceUnavailableException(`Provider model list failed: ${formatError(err)}`);
    } finally {
      clearTimeout(timeout);
    }
  }
}

function modelListUrl(config: ProbeConfig): string {
  return `${config.baseUrl}/models`;
}

function modelListHeaders(config: ProbeConfig): Record<string, string> {
  if (config.provider === 'gemini') {
    return { 'x-goog-api-key': config.apiKey };
  }
  if (config.provider === 'claude' || config.provider === 'anthropic-compatible') {
    return {
      'x-api-key': config.apiKey,
      'anthropic-version': '2023-06-01',
    };
  }
  return { Authorization: `Bearer ${config.apiKey}` };
}

function parseModelIds(provider: LlmProviderKind, body: Record<string, unknown>): string[] {
  const candidates = provider === 'gemini' ? body['models'] : (body['data'] ?? body['models']);
  if (!Array.isArray(candidates)) return [];

  const ids = candidates
    .map((item) => {
      if (typeof item === 'string') return item;
      if (!isRecord(item)) return null;
      const raw = item['id'] ?? item['name'];
      return typeof raw === 'string' ? raw.replace(/^models\//, '') : null;
    })
    .filter((id): id is string => Boolean(id?.trim()))
    .map((id) => id.trim());

  return [...new Set(ids)].sort((a, b) => a.localeCompare(b));
}

function parseJsonObject(text: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(text) as unknown;
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function extractErrorMessage(body: Record<string, unknown>): string | null {
  const error = body['error'];
  if (typeof error === 'string') return error;
  if (isRecord(error) && typeof error['message'] === 'string') return error['message'];
  if (typeof body['message'] === 'string') return body['message'];
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '');
}

function formatError(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
