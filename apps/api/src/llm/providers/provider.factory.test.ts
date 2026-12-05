/**
 * Unit tests for provider.factory.ts — registry dispatch and error handling.
 * The individual adapter modules are mocked so this test only verifies routing.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  mockGeminiAdapter,
  mockOpenAiAdapter,
  mockAnthropicAdapter,
  mockCreateGeminiAdapter,
  mockCreateOpenAiAdapter,
  mockCreateAnthropicAdapter,
} = vi.hoisted(() => {
  const mockGeminiAdapter = { createModel: vi.fn() };
  const mockOpenAiAdapter = { createModel: vi.fn() };
  const mockAnthropicAdapter = { createModel: vi.fn() };
  const mockCreateGeminiAdapter = vi.fn(() => mockGeminiAdapter);
  const mockCreateOpenAiAdapter = vi.fn(() => mockOpenAiAdapter);
  const mockCreateAnthropicAdapter = vi.fn(() => mockAnthropicAdapter);
  return {
    mockGeminiAdapter,
    mockOpenAiAdapter,
    mockAnthropicAdapter,
    mockCreateGeminiAdapter,
    mockCreateOpenAiAdapter,
    mockCreateAnthropicAdapter,
  };
});

vi.mock('./gemini.adapter', () => ({
  createGeminiAdapter: mockCreateGeminiAdapter,
}));

vi.mock('./openai.adapter', () => ({
  createOpenAiAdapter: mockCreateOpenAiAdapter,
}));

vi.mock('./anthropic.adapter', () => ({
  createAnthropicAdapter: mockCreateAnthropicAdapter,
}));

import { createAdapter } from './provider.factory';
import type { ResolvedLlmConfig } from './provider.types';

const BASE_CONFIG: ResolvedLlmConfig = { apiKey: 'test-key' };

beforeEach(() => {
  vi.clearAllMocks();
  mockCreateGeminiAdapter.mockReturnValue(mockGeminiAdapter);
  mockCreateOpenAiAdapter.mockReturnValue(mockOpenAiAdapter);
  mockCreateAnthropicAdapter.mockReturnValue(mockAnthropicAdapter);
});

describe('createAdapter — per-kind routing', () => {
  it('routes kind=gemini to createGeminiAdapter', () => {
    const adapter = createAdapter('gemini', BASE_CONFIG);

    expect(mockCreateGeminiAdapter).toHaveBeenCalledTimes(1);
    expect(mockCreateGeminiAdapter).toHaveBeenCalledWith(BASE_CONFIG);
    expect(adapter).toBe(mockGeminiAdapter);
  });

  it('routes kind=openai to createOpenAiAdapter', () => {
    const adapter = createAdapter('openai', BASE_CONFIG);

    expect(mockCreateOpenAiAdapter).toHaveBeenCalledTimes(1);
    expect(mockCreateOpenAiAdapter).toHaveBeenCalledWith(BASE_CONFIG);
    expect(adapter).toBe(mockOpenAiAdapter);
  });

  it('routes kind=claude to createAnthropicAdapter', () => {
    const adapter = createAdapter('claude', BASE_CONFIG);

    expect(mockCreateAnthropicAdapter).toHaveBeenCalledTimes(1);
    expect(mockCreateAnthropicAdapter).toHaveBeenCalledWith(BASE_CONFIG);
    expect(adapter).toBe(mockAnthropicAdapter);
  });

  it('routes kind=openai-compatible to createOpenAiAdapter', () => {
    const config: ResolvedLlmConfig = {
      apiKey: 'litellm-key',
      baseUrl: 'https://litellm.example.com/v1',
    };
    const adapter = createAdapter('openai-compatible', config);

    expect(mockCreateOpenAiAdapter).toHaveBeenCalledTimes(1);
    expect(mockCreateOpenAiAdapter).toHaveBeenCalledWith(config);
    expect(adapter).toBe(mockOpenAiAdapter);
  });

  it('routes kind=anthropic-compatible to createAnthropicAdapter', () => {
    const config: ResolvedLlmConfig = {
      apiKey: 'proxy-key',
      baseUrl: 'https://proxy.example.com/anthropic',
    };
    const adapter = createAdapter('anthropic-compatible', config);

    expect(mockCreateAnthropicAdapter).toHaveBeenCalledTimes(1);
    expect(mockCreateAnthropicAdapter).toHaveBeenCalledWith(config);
    expect(adapter).toBe(mockAnthropicAdapter);
  });
});

describe('createAdapter — baseUrl passthrough for *-compatible kinds', () => {
  it('passes baseUrl through to openai-compatible adapter', () => {
    const baseUrl = 'https://openrouter.ai/api/v1';
    createAdapter('openai-compatible', { apiKey: 'k', baseUrl });

    expect(mockCreateOpenAiAdapter).toHaveBeenCalledWith({ apiKey: 'k', baseUrl });
  });

  it('passes baseUrl through to anthropic-compatible adapter', () => {
    const baseUrl = 'https://bedrock-proxy.example.com';
    createAdapter('anthropic-compatible', { apiKey: 'k', baseUrl });

    expect(mockCreateAnthropicAdapter).toHaveBeenCalledWith({ apiKey: 'k', baseUrl });
  });
});

describe('createAdapter — unknown kind guard', () => {
  it('throws a descriptive error when given an unregistered kind', () => {
    expect(() =>
      createAdapter('unknown-provider' as never, BASE_CONFIG),
    ).toThrow(/unknown-provider/i);
  });

  it('error message lists the valid kinds', () => {
    let errorMessage = '';
    try {
      createAdapter('stale-db-value' as never, BASE_CONFIG);
    } catch (err) {
      errorMessage = (err as Error).message;
    }
    expect(errorMessage).toContain('gemini');
  });

  it('throws for an empty string kind', () => {
    expect(() =>
      createAdapter('' as never, BASE_CONFIG),
    ).toThrow();
  });
});
