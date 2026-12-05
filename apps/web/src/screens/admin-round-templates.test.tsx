/**
 * AdminRoundTemplates tests (HR-18 slice 2).
 *
 * Covers feature-flag rendering, list rendering, archive confirmation flow,
 * showArchived toggle re-fetch, and create/edit form validation.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import React from 'react';

vi.mock('@/providers/ui-prefs', () => ({
  useT: () => (key: string) => key,
  useLang: () => 'en',
}));

vi.mock('@/lib/errors', () => ({
  getUserMessage: (_e: unknown, _t: unknown, fallback?: string) => fallback ?? 'unexpectedError',
}));

vi.mock('@/lib/date-format', () => ({
  formatDate: (iso: string) => iso.slice(0, 10),
  useDateFormat: () => 'YYYY-MM-DD',
}));

vi.mock('@/lib/api', () => ({
  apiFetch: vi.fn(),
  getAccessToken: vi.fn(() => null),
}));

const flagState = { enabled: true };
vi.mock('@/lib/feature-flags', () => ({
  isRecruitmentLifecycleV2Enabled: () => flagState.enabled,
}));

import { apiFetch } from '@/lib/api';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AdminRoundTemplates } from '@/screens/admin/recruitment/admin-round-templates';

const mockApiFetch = vi.mocked(apiFetch);

function buildWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

const SAMPLE_TEMPLATES = [
  {
    id: 'tpl-1',
    name: 'Tech Screen',
    description: 'Initial 45-minute call with engineering',
    expectedMinutes: 45,
    createdByUserId: 'u-1',
    archivedAt: null,
    createdAt: '2026-05-10T00:00:00Z',
    updatedAt: '2026-05-10T00:00:00Z',
  },
];

beforeEach(() => {
  mockApiFetch.mockReset();
  flagState.enabled = true;
});

describe('AdminRoundTemplates — feature flag', () => {
  it('renders disabled placeholder when the flag is off', async () => {
    flagState.enabled = false;
    const Wrapper = buildWrapper();
    render(
      <Wrapper>
        <AdminRoundTemplates />
      </Wrapper>,
    );
    expect(screen.getByText('roundTemplatesDisabled')).toBeInTheDocument();
    expect(mockApiFetch).not.toHaveBeenCalled();
  });
});

describe('AdminRoundTemplates — list rendering', () => {
  it('renders templates returned by the API', async () => {
    mockApiFetch.mockResolvedValueOnce({ roundTemplates: SAMPLE_TEMPLATES });
    const Wrapper = buildWrapper();
    render(
      <Wrapper>
        <AdminRoundTemplates />
      </Wrapper>,
    );
    await waitFor(() => expect(screen.getByText('Tech Screen')).toBeInTheDocument());
    expect(screen.getByText('45m')).toBeInTheDocument();
    expect(screen.getByText('active')).toBeInTheDocument();
  });

  it('renders the empty-state when the list is empty', async () => {
    mockApiFetch.mockResolvedValueOnce({ roundTemplates: [] });
    const Wrapper = buildWrapper();
    render(
      <Wrapper>
        <AdminRoundTemplates />
      </Wrapper>,
    );
    await waitFor(() => expect(screen.getByText('noRoundTemplates')).toBeInTheDocument());
  });

  it('re-fetches with includeArchived=true when the checkbox toggles', async () => {
    mockApiFetch.mockResolvedValue({ roundTemplates: [] });
    const Wrapper = buildWrapper();
    render(
      <Wrapper>
        <AdminRoundTemplates />
      </Wrapper>,
    );
    await waitFor(() =>
      expect(mockApiFetch).toHaveBeenLastCalledWith('/recruitment/round-templates'),
    );

    fireEvent.click(screen.getByLabelText('showArchived'));

    await waitFor(() =>
      expect(mockApiFetch).toHaveBeenLastCalledWith(
        '/recruitment/round-templates?includeArchived=true',
      ),
    );
  });
});

describe('AdminRoundTemplates — archive confirmation', () => {
  it('issues a DELETE only after the user confirms', async () => {
    mockApiFetch.mockResolvedValue({ roundTemplates: SAMPLE_TEMPLATES });
    const Wrapper = buildWrapper();
    const originalConfirm = window.confirm;

    window.confirm = vi.fn(() => false);
    render(
      <Wrapper>
        <AdminRoundTemplates />
      </Wrapper>,
    );
    await waitFor(() => expect(screen.getByText('Tech Screen')).toBeInTheDocument());

    fireEvent.click(screen.getByTitle('archive'));
    expect(window.confirm).toHaveBeenCalledWith('confirmArchiveRoundTemplate');
    // Only the initial list GET should have happened.
    expect(
      mockApiFetch.mock.calls.filter(
        ([, init]) => (init as RequestInit | undefined)?.method === 'DELETE',
      ),
    ).toHaveLength(0);

    window.confirm = vi.fn(() => true);
    fireEvent.click(screen.getByTitle('archive'));
    await waitFor(() =>
      expect(
        mockApiFetch.mock.calls.some(
          ([url, init]) =>
            String(url) === '/recruitment/round-templates/tpl-1' &&
            (init as RequestInit | undefined)?.method === 'DELETE',
        ),
      ).toBe(true),
    );

    window.confirm = originalConfirm;
  });
});

describe('AdminRoundTemplates — create form validation', () => {
  it('blocks submit when expectedMinutes is out of range', async () => {
    mockApiFetch.mockResolvedValue({ roundTemplates: [] });
    const Wrapper = buildWrapper();
    render(
      <Wrapper>
        <AdminRoundTemplates />
      </Wrapper>,
    );

    fireEvent.click(screen.getByText('add'));
    fireEvent.change(screen.getByLabelText('name'), { target: { value: 'Tech Screen' } });
    fireEvent.change(screen.getByLabelText('expectedMinutes'), { target: { value: '1' } });
    // Bypass the browser-native min/max so we can hit the JS guard directly.
    const form = screen.getByText('newRoundTemplate').closest('form')!;
    fireEvent.submit(form);

    await waitFor(() => expect(screen.getByText('expectedMinutesRange')).toBeInTheDocument());
    expect(
      mockApiFetch.mock.calls.some(
        ([, init]) => (init as RequestInit | undefined)?.method === 'POST',
      ),
    ).toBe(false);
  });

  it('POSTs valid values', async () => {
    mockApiFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'POST') {
        return { roundTemplate: { id: 'tpl-new' } };
      }
      return { roundTemplates: [] };
    });

    const Wrapper = buildWrapper();
    render(
      <Wrapper>
        <AdminRoundTemplates />
      </Wrapper>,
    );

    fireEvent.click(screen.getByText('add'));
    fireEvent.change(screen.getByLabelText('name'), { target: { value: 'Onsite' } });
    fireEvent.change(screen.getByLabelText('expectedMinutes'), { target: { value: '240' } });
    fireEvent.submit(screen.getByText('newRoundTemplate').closest('form')!);

    await waitFor(() => {
      const postCall = mockApiFetch.mock.calls.find(
        ([, init]) => (init as RequestInit | undefined)?.method === 'POST',
      );
      expect(postCall).toBeDefined();
      const body = JSON.parse((postCall?.[1] as { body: string }).body) as Record<string, unknown>;
      expect(body.name).toBe('Onsite');
      expect(body.expectedMinutes).toBe(240);
    });
  });
});
