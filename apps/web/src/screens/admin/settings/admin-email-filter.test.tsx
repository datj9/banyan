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
import {
  AdminEmailFilter,
  type EmailFilterEntry,
} from '@/screens/admin/settings/admin-email-filter';

const mockApiFetch = vi.mocked(apiFetch);

function buildWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

const MOCK_WHITELIST: EmailFilterEntry[] = [
  {
    id: 'wl-1',
    pattern: 'alice@example.com',
    listType: 'whitelist',
    note: 'CEO personal',
    createdBy: 'admin',
    createdAt: '2024-01-01T00:00:00Z',
  },
  {
    id: 'wl-2',
    pattern: '@example.com',
    listType: 'whitelist',
    createdBy: 'admin',
    createdAt: '2024-01-02T00:00:00Z',
  },
];

const MOCK_BLACKLIST: EmailFilterEntry[] = [
  {
    id: 'bl-1',
    pattern: 'spam@example.com',
    listType: 'blacklist',
    note: 'Known spam',
    createdBy: 'admin',
    createdAt: '2024-01-03T00:00:00Z',
  },
];

const MOCK_FILTER_DATA = {
  whitelist: MOCK_WHITELIST,
  blacklist: MOCK_BLACKLIST,
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('AdminEmailFilter', () => {
  it('renders whitelist and blacklist entries from GET response', async () => {
    mockApiFetch.mockResolvedValue(MOCK_FILTER_DATA);

    render(<AdminEmailFilter />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('alice@example.com')).toBeDefined();
      expect(screen.getByText('@example.com')).toBeDefined();
      expect(screen.getByText('spam@example.com')).toBeDefined();
    });
  });

  it('renders whitelist empty state when whitelist is empty', async () => {
    mockApiFetch.mockResolvedValue({ whitelist: [], blacklist: MOCK_BLACKLIST });

    render(<AdminEmailFilter />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('emailFilterWhitelistEmpty')).toBeDefined();
    });
  });

  it('renders blacklist empty state when blacklist is empty', async () => {
    mockApiFetch.mockResolvedValue({ whitelist: MOCK_WHITELIST, blacklist: [] });

    render(<AdminEmailFilter />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('emailFilterBlacklistEmpty')).toBeDefined();
    });
  });

  it('submitting the add form calls POST /admin/email-filter with correct payload', async () => {
    mockApiFetch.mockImplementation((url: string, init?: RequestInit) => {
      if (!init?.method || init.method === 'GET') {
        return Promise.resolve(MOCK_FILTER_DATA);
      }
      return Promise.resolve({
        id: 'new-1',
        pattern: 'bob@example.com',
        listType: 'whitelist',
        createdBy: 'admin',
        createdAt: '2024-01-05T00:00:00Z',
      });
    });

    render(<AdminEmailFilter />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('alice@example.com')).toBeDefined();
    });

    const patternInput = screen.getByLabelText('emailFilterPatternLabel');
    fireEvent.change(patternInput, { target: { value: 'bob@example.com' } });

    const listTypeSelect = screen.getByLabelText('emailFilterListTypeLabel');
    fireEvent.change(listTypeSelect, { target: { value: 'whitelist' } });

    const addButton = screen.getByText('emailFilterAdd');
    fireEvent.click(addButton);

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith('/admin/email-filter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pattern: 'bob@example.com', listType: 'whitelist' }),
      });
    });
  });

  it('clicking delete calls DELETE /admin/email-filter/:id with the correct id', async () => {
    mockApiFetch.mockImplementation((url: string, init?: RequestInit) => {
      if (!init?.method || init.method === 'GET') {
        return Promise.resolve(MOCK_FILTER_DATA);
      }
      return Promise.resolve({ id: 'wl-1' });
    });

    render(<AdminEmailFilter />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('alice@example.com')).toBeDefined();
    });

    const deleteButton = screen.getByLabelText('emailFilterDelete alice@example.com');
    fireEvent.click(deleteButton);

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith('/admin/email-filter/wl-1', {
        method: 'DELETE',
      });
    });
  });

  it('renders error alert when GET fails', async () => {
    mockApiFetch.mockRejectedValue(new Error('Network error'));

    render(<AdminEmailFilter />, { wrapper: buildWrapper() });

    await waitFor(() => {
      const alerts = screen.getAllByRole('alert');
      expect(alerts.length).toBeGreaterThan(0);
    });
  });
});
