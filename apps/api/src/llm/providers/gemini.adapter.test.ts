/**
 * Unit tests for gemini.adapter.ts
 * The @ai-sdk/google module is mocked so we never hit the real API.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

// vi.mock is hoisted — variables used inside the factory must be declared via
// vi.hoisted() so they are available before the module is initialised.
const { mockGoogleProvider, mockCreateGoogleGenerativeAI } = vi.hoisted(() => {
  const mockGoogleProvider = vi.fn();
  const mockCreateGoogleGenerativeAI = vi.fn(() => mockGoogleProvider);
  return { mockGoogleProvider, mockCreateGoogleGenerativeAI };
});

vi.mock('@ai-sdk/google', () => ({
  createGoogleGenerativeAI: mockCreateGoogleGenerativeAI,
}));

import { createGeminiAdapter } from './gemini.adapter';

beforeEach(() => {
  vi.clearAllMocks();
  mockGoogleProvider.mockReturnValue({ provider: 'google', modelId: 'test' });
  mockCreateGoogleGenerativeAI.mockReturnValue(mockGoogleProvider);
});

describe('createGeminiAdapter', () => {
  it('returns an adapter with a createModel method', () => {
    const adapter = createGeminiAdapter({ apiKey: 'fake-api-key' });
    expect(adapter).toHaveProperty('createModel');
    expect(typeof adapter.createModel).toBe('function');
  });

  it('createModel calls the google provider with the given model ID', () => {
    const adapter = createGeminiAdapter({ apiKey: 'my-key-123' });
    adapter.createModel('gemini-2.0-flash-preview');

    expect(mockGoogleProvider).toHaveBeenCalledTimes(1);
    expect(mockGoogleProvider).toHaveBeenCalledWith('gemini-2.0-flash-preview');
  });

  it('passes the apiKey to createGoogleGenerativeAI', () => {
    createGeminiAdapter({ apiKey: 'secret-key-abc' });

    expect(mockCreateGoogleGenerativeAI).toHaveBeenCalledWith(
      expect.objectContaining({ apiKey: 'secret-key-abc' }),
    );
  });

  it('createModel returns the model object from the google provider', () => {
    const fakeModel = { provider: 'google', modelId: 'gemini-2.0-flash-preview' };
    mockGoogleProvider.mockReturnValue(fakeModel);

    const adapter = createGeminiAdapter({ apiKey: 'my-key' });
    const model = adapter.createModel('gemini-2.0-flash-preview');

    expect(model).toBe(fakeModel);
  });

  it('creates a fresh google provider instance per adapter call', () => {
    createGeminiAdapter({ apiKey: 'key-a' });
    createGeminiAdapter({ apiKey: 'key-b' });

    expect(mockCreateGoogleGenerativeAI).toHaveBeenCalledTimes(2);
  });

  it('passes baseURL to createGoogleGenerativeAI when baseUrl is supplied', () => {
    createGeminiAdapter({ apiKey: 'k', baseUrl: 'https://proxy.example.com' });

    expect(mockCreateGoogleGenerativeAI).toHaveBeenCalledWith(
      expect.objectContaining({ baseURL: 'https://proxy.example.com' }),
    );
  });
});
