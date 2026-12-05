/**
 * Component tests for AdminLlmConfig screen.
 *
 * Covers:
 * - Base URL field visible for all providers, required only for *-compatible kinds
 * - Masked key rendered from GET response with hasApiKey hint text
 * - Submitting without retyping the key omits apiKey from PUT body
 * - Submitting with a new key includes apiKey in PUT body
 * - Model and fastModel fields are free-text inputs (editable)
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
}));

vi.mock('@/providers/ui-prefs', () => ({
  useT: () => (key: string) => key,
}));

vi.mock('@/lib/errors', () => ({
  getUserMessage: (_err: unknown, _t: unknown, fallback?: string) => fallback ?? 'error',
}));

vi.mock('@/lib/api', () => ({
  apiFetch: vi.fn(),
}));

import { apiFetch } from '@/lib/api';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AdminLlmConfig } from '@/screens/admin/settings/admin-llm-config';

const mockApiFetch = vi.mocked(apiFetch);

function buildWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

interface MockConfigData {
  provider: string;
  model: string;
  fastModel: string;
  baseUrl: string | null;
  maskedApiKey: string | null;
  hasApiKey: boolean;
}

const DEFAULT_CONFIG: MockConfigData = {
  provider: 'gemini',
  model: 'gemini-3-flash-preview',
  fastModel: 'gemini-3-flash-lite-preview',
  baseUrl: null,
  maskedApiKey: '****abcd',
  hasApiKey: true,
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('AdminLlmConfig — base URL field visibility', () => {
  it('shows the optional Base URL field when provider is gemini', async () => {
    mockApiFetch.mockResolvedValue({ ...DEFAULT_CONFIG, provider: 'gemini' });

    render(<AdminLlmConfig />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('Provider Configuration')).toBeDefined();
    });

    expect(screen.getByText(/Base URL/i)).toBeDefined();
    expect(screen.getByText(/Leave blank to use the provider default endpoint/i)).toBeDefined();
  });

  it('shows the optional Base URL field when provider is openai', async () => {
    mockApiFetch.mockResolvedValue({ ...DEFAULT_CONFIG, provider: 'openai' });

    render(<AdminLlmConfig />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('Provider Configuration')).toBeDefined();
    });

    expect(screen.getByText(/Base URL/i)).toBeDefined();
  });

  it('shows the optional Base URL field when provider is claude', async () => {
    mockApiFetch.mockResolvedValue({ ...DEFAULT_CONFIG, provider: 'claude' });

    render(<AdminLlmConfig />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('Provider Configuration')).toBeDefined();
    });

    expect(screen.getByText(/Base URL/i)).toBeDefined();
  });

  it('shows the Base URL field when provider is openai-compatible', async () => {
    mockApiFetch.mockResolvedValue({
      ...DEFAULT_CONFIG,
      provider: 'openai-compatible',
      baseUrl: 'https://litellm.example.com/v1',
    });

    render(<AdminLlmConfig />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText(/Required for OpenAI-compatible/i)).toBeDefined();
    });
  });

  it('shows the Base URL field when provider is anthropic-compatible', async () => {
    mockApiFetch.mockResolvedValue({
      ...DEFAULT_CONFIG,
      provider: 'anthropic-compatible',
      baseUrl: 'https://proxy.example.com',
    });

    render(<AdminLlmConfig />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText(/Required for OpenAI-compatible/i)).toBeDefined();
    });
  });

  it('changes Base URL help text after user switches provider to openai-compatible', async () => {
    mockApiFetch.mockResolvedValue({ ...DEFAULT_CONFIG, provider: 'gemini' });

    render(<AdminLlmConfig />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('Provider Configuration')).toBeDefined();
    });

    expect(screen.getByText(/Leave blank to use the provider default endpoint/i)).toBeDefined();

    // Switch provider dropdown to openai-compatible
    const select = screen.getAllByRole('combobox')[0];
    fireEvent.change(select, { target: { value: 'openai-compatible' } });

    await waitFor(() => {
      expect(screen.getByText(/Required for OpenAI-compatible/i)).toBeDefined();
    });
  });
});

describe('AdminLlmConfig — masked key rendering', () => {
  it('renders the masked key when hasApiKey is true', async () => {
    mockApiFetch.mockResolvedValue({
      ...DEFAULT_CONFIG,
      maskedApiKey: '****abcd',
      hasApiKey: true,
    });

    render(<AdminLlmConfig />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText(/\*\*\*\*abcd/)).toBeDefined();
    });
  });

  it('shows "leave blank to keep the existing key" hint when hasApiKey is true and key field is empty', async () => {
    mockApiFetch.mockResolvedValue({ ...DEFAULT_CONFIG, hasApiKey: true });

    render(<AdminLlmConfig />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText(/leave blank to keep the existing key/i)).toBeDefined();
    });
  });

  it('does NOT render masked key when hasApiKey is false', async () => {
    mockApiFetch.mockResolvedValue({
      ...DEFAULT_CONFIG,
      maskedApiKey: null,
      hasApiKey: false,
    });

    render(<AdminLlmConfig />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('Provider Configuration')).toBeDefined();
    });

    expect(screen.queryByText(/leave blank to keep the existing key/i)).toBeNull();
  });
});

describe('AdminLlmConfig — submit without retyping key omits apiKey from request', () => {
  it('omits apiKey from PUT body when the key field is left empty', async () => {
    mockApiFetch.mockImplementation((url: string, options?: RequestInit) => {
      if (!options?.method || options.method === 'GET') {
        return Promise.resolve(DEFAULT_CONFIG);
      }
      // PUT response
      return Promise.resolve(DEFAULT_CONFIG);
    });

    render(<AdminLlmConfig />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('Provider Configuration')).toBeDefined();
    });

    // Submit without touching the API key field
    const saveButton = screen.getByRole('button', { name: /save/i });
    fireEvent.click(saveButton);

    await waitFor(() => {
      const putCalls = mockApiFetch.mock.calls.filter(
        ([, opts]) => (opts as RequestInit)?.method === 'PUT',
      );
      expect(putCalls).toHaveLength(1);
      const body = JSON.parse((putCalls[0]?.[1] as RequestInit)?.body as string);
      expect(body).not.toHaveProperty('apiKey');
    });
  });
});

describe('AdminLlmConfig — submit with new key includes apiKey in request', () => {
  it('includes apiKey in PUT body when the admin types a new key', async () => {
    mockApiFetch.mockImplementation((url: string, options?: RequestInit) => {
      if (!options?.method || options.method === 'GET') {
        return Promise.resolve(DEFAULT_CONFIG);
      }
      return Promise.resolve(DEFAULT_CONFIG);
    });

    render(<AdminLlmConfig />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('Provider Configuration')).toBeDefined();
    });

    // Type a new API key in the password field
    const keyInput = screen.getByPlaceholderText(/enter new key to replace/i);
    fireEvent.change(keyInput, { target: { value: 'new-secret-key-typed-by-admin' } });

    const saveButton = screen.getByRole('button', { name: /save/i });
    fireEvent.click(saveButton);

    await waitFor(() => {
      const putCalls = mockApiFetch.mock.calls.filter(
        ([, opts]) => (opts as RequestInit)?.method === 'PUT',
      );
      expect(putCalls).toHaveLength(1);
      const body = JSON.parse((putCalls[0]?.[1] as RequestInit)?.body as string);
      expect(body).toHaveProperty('apiKey', 'new-secret-key-typed-by-admin');
    });
  });
});

describe('AdminLlmConfig — model and fastModel are free-text editable', () => {
  it('allows editing the model ID to a custom value', async () => {
    mockApiFetch.mockImplementation((url: string, options?: RequestInit) => {
      if (!options?.method || options.method === 'GET') {
        return Promise.resolve(DEFAULT_CONFIG);
      }
      return Promise.resolve(DEFAULT_CONFIG);
    });

    render(<AdminLlmConfig />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('Provider Configuration')).toBeDefined();
    });

    const modelInput = screen.getByPlaceholderText(/e.g. gemini-2.0-flash-preview/i);
    fireEvent.change(modelInput, { target: { value: 'my-custom-model-2099' } });

    const saveButton = screen.getByRole('button', { name: /save/i });
    fireEvent.click(saveButton);

    await waitFor(() => {
      const putCalls = mockApiFetch.mock.calls.filter(
        ([, opts]) => (opts as RequestInit)?.method === 'PUT',
      );
      expect(putCalls).toHaveLength(1);
      const body = JSON.parse((putCalls[0]?.[1] as RequestInit)?.body as string);
      expect(body.model).toBe('my-custom-model-2099');
    });
  });

  it('sends an error when model field is empty on submit', async () => {
    mockApiFetch.mockResolvedValue(DEFAULT_CONFIG);

    render(<AdminLlmConfig />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('Provider Configuration')).toBeDefined();
    });

    // Clear the model field
    const modelInput = screen.getByPlaceholderText(/e.g. gemini-2.0-flash-preview/i);
    fireEvent.change(modelInput, { target: { value: '' } });

    const saveButton = screen.getByRole('button', { name: /save/i });
    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(screen.getByText(/model is required/i)).toBeDefined();
    });
  });
});

describe('AdminLlmConfig — GET endpoint called on mount', () => {
  it('fetches LLM config from the correct API endpoint', async () => {
    mockApiFetch.mockResolvedValue(DEFAULT_CONFIG);

    render(<AdminLlmConfig />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith('/admin/llm-config');
    });
  });
});

describe('AdminLlmConfig — provider and model connection checks', () => {
  it('loads provider models and exposes them as model suggestions', async () => {
    mockApiFetch.mockImplementation((url: string) => {
      if (url === '/admin/llm-config') return Promise.resolve(DEFAULT_CONFIG);
      if (url === '/admin/llm-config/models') {
        return Promise.resolve({
          provider: 'gemini',
          baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
          models: ['gemini-3-flash-preview', 'gemini-3-flash-lite-preview'],
          latencyMs: 25,
        });
      }
      return Promise.resolve(DEFAULT_CONFIG);
    });

    render(<AdminLlmConfig />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('Provider Configuration')).toBeDefined();
    });

    fireEvent.click(screen.getByRole('button', { name: /load models/i }));

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith(
        '/admin/llm-config/models',
        expect.objectContaining({ method: 'POST' }),
      );
      expect(screen.getByText(/2 provider models are available/i)).toBeDefined();
    });
  });

  it('checks provider connection with baseUrl and typed API key', async () => {
    mockApiFetch.mockImplementation((url: string) => {
      if (url === '/admin/llm-config') return Promise.resolve(DEFAULT_CONFIG);
      if (url === '/admin/llm-config/check-provider') {
        return Promise.resolve({
          ok: true,
          provider: 'openai',
          baseUrl: 'https://proxy.example.com/v1',
          modelCount: 3,
          latencyMs: 30,
        });
      }
      return Promise.resolve(DEFAULT_CONFIG);
    });

    render(<AdminLlmConfig />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('Provider Configuration')).toBeDefined();
    });

    const baseUrlInput = screen.getByPlaceholderText('https://api.openai.com/v1');
    fireEvent.change(baseUrlInput, { target: { value: 'https://proxy.example.com/v1' } });
    const keyInput = screen.getByPlaceholderText(/enter new key to replace/i);
    fireEvent.change(keyInput, { target: { value: 'typed-key' } });

    fireEvent.click(screen.getByRole('button', { name: /check provider/i }));

    await waitFor(() => {
      const call = mockApiFetch.mock.calls.find(
        ([url]) => url === '/admin/llm-config/check-provider',
      );
      expect(call).toBeDefined();
      const body = JSON.parse((call?.[1] as RequestInit).body as string);
      expect(body).toMatchObject({
        provider: 'gemini',
        baseUrl: 'https://proxy.example.com/v1',
        apiKey: 'typed-key',
      });
      expect(screen.getByText(/Provider connection OK/i)).toBeDefined();
    });
  });

  it('checks the selected model connection', async () => {
    mockApiFetch.mockImplementation((url: string) => {
      if (url === '/admin/llm-config') return Promise.resolve(DEFAULT_CONFIG);
      if (url === '/admin/llm-config/check-model') {
        return Promise.resolve({
          ok: true,
          provider: 'gemini',
          baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
          model: 'gemini-3-flash-preview',
          latencyMs: 40,
        });
      }
      return Promise.resolve(DEFAULT_CONFIG);
    });

    render(<AdminLlmConfig />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('Provider Configuration')).toBeDefined();
    });

    fireEvent.click(screen.getByRole('button', { name: /check model/i }));

    await waitFor(() => {
      const call = mockApiFetch.mock.calls.find(([url]) => url === '/admin/llm-config/check-model');
      expect(call).toBeDefined();
      const body = JSON.parse((call?.[1] as RequestInit).body as string);
      expect(body).toMatchObject({ provider: 'gemini', model: 'gemini-3-flash-preview' });
      expect(screen.getByText(/Model connection OK/i)).toBeDefined();
    });
  });
});
