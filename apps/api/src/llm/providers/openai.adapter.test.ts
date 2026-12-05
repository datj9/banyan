/**
 * Unit tests for openai.adapter.ts
 * Covers both the fixed OpenAI endpoint and the openai-compatible (custom baseUrl) path.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockOpenAiProvider, mockCreateOpenAI } = vi.hoisted(() => {
  const mockOpenAiProvider = vi.fn();
  // Expose a `.chat` method so tests can assert which path is taken.
  mockOpenAiProvider.chat = vi.fn();
  const mockCreateOpenAI = vi.fn(() => mockOpenAiProvider);
  return { mockOpenAiProvider, mockCreateOpenAI };
});

vi.mock('@ai-sdk/openai', () => ({
  createOpenAI: mockCreateOpenAI,
}));

import { createOpenAiAdapter } from './openai.adapter';

beforeEach(() => {
  vi.clearAllMocks();
  mockOpenAiProvider.mockReturnValue({ provider: 'openai', modelId: 'test' });
  mockOpenAiProvider.chat.mockReturnValue({ provider: 'openai.chat', modelId: 'test' });
  mockCreateOpenAI.mockReturnValue(mockOpenAiProvider);
});

describe('createOpenAiAdapter', () => {
  it('returns an adapter with a createModel method', () => {
    const adapter = createOpenAiAdapter({ apiKey: 'sk-test' });
    expect(adapter).toHaveProperty('createModel');
    expect(typeof adapter.createModel).toBe('function');
  });

  it('creates an OpenAI provider with the supplied apiKey', () => {
    createOpenAiAdapter({ apiKey: 'sk-my-key' });

    expect(mockCreateOpenAI).toHaveBeenCalledWith(expect.objectContaining({ apiKey: 'sk-my-key' }));
  });

  it('does NOT set baseURL when baseUrl is omitted (standard OpenAI path)', () => {
    createOpenAiAdapter({ apiKey: 'sk-key' });

    const callArgs = mockCreateOpenAI.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(callArgs).not.toHaveProperty('baseURL');
  });

  it('honours optional baseUrl for openai-compatible endpoints (LiteLLM/OpenRouter)', () => {
    const baseUrl = 'https://my-litellm.example.com/v1';
    createOpenAiAdapter({ apiKey: 'sk-key', baseUrl });

    expect(mockCreateOpenAI).toHaveBeenCalledWith(expect.objectContaining({ baseURL: baseUrl }));
  });

  it('calls the default provider callable with the model ID when no baseUrl is set', () => {
    const adapter = createOpenAiAdapter({ apiKey: 'sk-k' });
    adapter.createModel('gpt-4o');

    expect(mockOpenAiProvider).toHaveBeenCalledWith('gpt-4o');
    expect(mockOpenAiProvider.chat).not.toHaveBeenCalled();
  });

  it('returns the model object from the openai provider', () => {
    const fakeModel = { provider: 'openai', modelId: 'gpt-4o-mini' };
    mockOpenAiProvider.mockReturnValue(fakeModel);

    const adapter = createOpenAiAdapter({ apiKey: 'sk' });
    expect(adapter.createModel('gpt-4o-mini')).toBe(fakeModel);
  });

  it('works with an Azure OpenAI baseUrl (openai-compatible path)', () => {
    const azureBaseUrl = 'https://my-resource.openai.azure.com/openai/deployments/gpt4/';
    createOpenAiAdapter({ apiKey: 'azure-key', baseUrl: azureBaseUrl });

    expect(mockCreateOpenAI).toHaveBeenCalledWith(
      expect.objectContaining({ baseURL: azureBaseUrl }),
    );
  });

  it('uses provider.chat(modelId) when baseUrl is set (gateway: Chat Completions path)', () => {
    const adapter = createOpenAiAdapter({
      apiKey: 'sk-gw',
      baseUrl: 'https://llm-gateway.example.com/v1',
    });
    adapter.createModel('gpt-4o');

    expect(mockOpenAiProvider.chat).toHaveBeenCalledWith('gpt-4o');
    expect(mockOpenAiProvider).not.toHaveBeenCalledWith('gpt-4o');
  });

  it('uses the default provider callable (NOT .chat) when no baseUrl is set (real OpenAI path)', () => {
    const adapter = createOpenAiAdapter({ apiKey: 'sk-real' });
    adapter.createModel('gpt-4o-mini');

    expect(mockOpenAiProvider).toHaveBeenCalledWith('gpt-4o-mini');
    expect(mockOpenAiProvider.chat).not.toHaveBeenCalled();
  });
});
