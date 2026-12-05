import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { LlmModelCatalogService } from '@/llm/llm-model-catalog.service';
import type { LlmConfigService } from '@/llm/llm-config.service';

const { mockGenerateText, mockCreateAdapter, mockCreateModel } = vi.hoisted(() => ({
  mockGenerateText: vi.fn(),
  mockCreateAdapter: vi.fn(),
  mockCreateModel: vi.fn(),
}));

vi.mock('ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('ai')>();
  return { ...actual, generateText: mockGenerateText };
});

vi.mock('@/llm/providers/provider.factory', () => ({
  createAdapter: mockCreateAdapter,
}));

function makeConfigService(
  overrides: Partial<Awaited<ReturnType<LlmConfigService['resolveActiveConfig']>>> = {},
) {
  return {
    resolveActiveConfig: vi.fn().mockResolvedValue({
      provider: 'openai',
      modelId: 'gpt-4o',
      fastModelId: 'gpt-4o-mini',
      apiKey: 'stored-key',
      baseUrl: undefined,
      ...overrides,
    }),
  } as unknown as LlmConfigService;
}

function jsonResponse(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
}

describe('LlmModelCatalogService.listModels', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ data: [{ id: 'gpt-4o' }, { id: 'gpt-4o-mini' }] })),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('lists OpenAI models from the default endpoint using the stored API key', async () => {
    const service = new LlmModelCatalogService(makeConfigService());

    const result = await service.listModels({ provider: 'openai' });

    expect(result.models).toEqual(['gpt-4o', 'gpt-4o-mini']);
    expect(global.fetch).toHaveBeenCalledWith(
      'https://api.openai.com/v1/models',
      expect.objectContaining({
        method: 'GET',
        headers: { Authorization: 'Bearer stored-key' },
      }),
    );
  });

  it('lists Gemini model names and strips the models/ prefix', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(jsonResponse({ models: [{ name: 'models/gemini-3-flash-preview' }] })),
    );
    const service = new LlmModelCatalogService(makeConfigService({ provider: 'gemini' }));

    const result = await service.listModels({ provider: 'gemini', apiKey: 'typed-key' });

    expect(result.models).toEqual(['gemini-3-flash-preview']);
    expect(global.fetch).toHaveBeenCalledWith(
      'https://generativelanguage.googleapis.com/v1beta/models',
      expect.objectContaining({
        headers: { 'x-goog-api-key': 'typed-key' },
      }),
    );
  });

  it('requires baseUrl for openai-compatible providers', async () => {
    const service = new LlmModelCatalogService(makeConfigService({ provider: 'gemini' }));

    await expect(service.listModels({ provider: 'openai-compatible' })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('uses a supplied compatible baseUrl for model discovery', async () => {
    const service = new LlmModelCatalogService(makeConfigService());

    await service.listModels({
      provider: 'openai-compatible',
      baseUrl: 'https://litellm.example.com/v1/',
      apiKey: 'typed-key',
    });

    expect(global.fetch).toHaveBeenCalledWith(
      'https://litellm.example.com/v1/models',
      expect.objectContaining({ headers: { Authorization: 'Bearer typed-key' } }),
    );
  });
});

describe('LlmModelCatalogService checks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ data: [{ id: 'gpt-4o' }] })));
    mockCreateModel.mockReturnValue({ provider: 'mock', modelId: 'gpt-4o' });
    mockCreateAdapter.mockReturnValue({ createModel: mockCreateModel });
    mockGenerateText.mockResolvedValue({ text: 'ok' });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('checkProvider succeeds when models can be listed', async () => {
    const service = new LlmModelCatalogService(makeConfigService());

    const result = await service.checkProvider({ provider: 'openai' });

    expect(result.ok).toBe(true);
    expect(result.modelCount).toBe(1);
  });

  it('checkModel builds through the production adapter path and generates text', async () => {
    const service = new LlmModelCatalogService(makeConfigService());

    const result = await service.checkModel({
      provider: 'openai',
      baseUrl: 'https://proxy.example.com/v1',
      model: 'gpt-4o',
    });

    expect(result.ok).toBe(true);
    expect(mockCreateAdapter).toHaveBeenCalledWith('openai', {
      apiKey: 'stored-key',
      baseUrl: 'https://proxy.example.com/v1',
    });
    expect(mockCreateModel).toHaveBeenCalledWith('gpt-4o');
    expect(mockGenerateText).toHaveBeenCalledWith(
      expect.objectContaining({ model: { provider: 'mock', modelId: 'gpt-4o' } }),
    );
  });
});
