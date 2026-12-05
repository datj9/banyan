/**
 * Unit tests for anthropic.adapter.ts
 * Covers both the fixed Anthropic endpoint and the anthropic-compatible (custom baseUrl) path.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockAnthropicProvider, mockCreateAnthropic } = vi.hoisted(() => {
  const mockAnthropicProvider = vi.fn();
  const mockCreateAnthropic = vi.fn(() => mockAnthropicProvider);
  return { mockAnthropicProvider, mockCreateAnthropic };
});

vi.mock('@ai-sdk/anthropic', () => ({
  createAnthropic: mockCreateAnthropic,
}));

import { createAnthropicAdapter } from './anthropic.adapter';

beforeEach(() => {
  vi.clearAllMocks();
  mockAnthropicProvider.mockReturnValue({ provider: 'anthropic', modelId: 'test' });
  mockCreateAnthropic.mockReturnValue(mockAnthropicProvider);
});

describe('createAnthropicAdapter', () => {
  it('returns an adapter with a createModel method', () => {
    const adapter = createAnthropicAdapter({ apiKey: 'sk-ant-test' });
    expect(adapter).toHaveProperty('createModel');
    expect(typeof adapter.createModel).toBe('function');
  });

  it('creates an Anthropic provider with the supplied apiKey', () => {
    createAnthropicAdapter({ apiKey: 'sk-ant-my-key' });

    expect(mockCreateAnthropic).toHaveBeenCalledWith(
      expect.objectContaining({ apiKey: 'sk-ant-my-key' }),
    );
  });

  it('does NOT set baseURL when baseUrl is omitted (standard Anthropic path)', () => {
    createAnthropicAdapter({ apiKey: 'sk-ant-key' });

    const callArgs = mockCreateAnthropic.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(callArgs).not.toHaveProperty('baseURL');
  });

  it('honours optional baseUrl for anthropic-compatible endpoints (proxy/Bedrock)', () => {
    const baseUrl = 'https://my-anthropic-proxy.example.com';
    createAnthropicAdapter({ apiKey: 'sk-ant-key', baseUrl });

    expect(mockCreateAnthropic).toHaveBeenCalledWith(
      expect.objectContaining({ baseURL: baseUrl }),
    );
  });

  it('calls the provider with the given model ID', () => {
    const adapter = createAnthropicAdapter({ apiKey: 'sk-ant' });
    adapter.createModel('claude-sonnet-4-5');

    expect(mockAnthropicProvider).toHaveBeenCalledWith('claude-sonnet-4-5');
  });

  it('returns the model object from the anthropic provider', () => {
    const fakeModel = { provider: 'anthropic', modelId: 'claude-3-haiku' };
    mockAnthropicProvider.mockReturnValue(fakeModel);

    const adapter = createAnthropicAdapter({ apiKey: 'sk-ant' });
    expect(adapter.createModel('claude-3-haiku')).toBe(fakeModel);
  });

  it('works with an anthropic-compatible proxy baseUrl', () => {
    const proxyBaseUrl = 'https://proxy.internal.example.com/anthropic/v1';
    createAnthropicAdapter({ apiKey: 'proxy-key', baseUrl: proxyBaseUrl });

    expect(mockCreateAnthropic).toHaveBeenCalledWith(
      expect.objectContaining({ baseURL: proxyBaseUrl }),
    );
  });
});
