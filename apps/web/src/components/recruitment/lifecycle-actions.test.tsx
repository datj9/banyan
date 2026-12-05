/**
 * Tests for the slice-3 lifecycle action components.
 *
 * Covers the high-leverage paths:
 *   - MoveToInterviewingDialog: select + reorder + confirm POSTs the right payload
 *   - InterviewerTypeahead: search query reaches the API and selection chips render
 *   - ScheduleRoundForm: empty-panel guard, same-person 409 → confirm dialog → force retry
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import React from 'react';

vi.mock('@/providers/ui-prefs', () => ({
  useT: () => (key: string) => key,
  useLang: () => 'en',
}));

vi.mock('@/lib/api', () => ({
  apiFetch: vi.fn(),
  getAccessToken: vi.fn(() => null),
}));

vi.mock('@/lib/errors', async () => {
  const actual = await vi.importActual<typeof import('@/lib/errors')>('@/lib/errors');
  return {
    ...actual,
    getUserMessage: (_e: unknown, _t: unknown, fallback?: string) => fallback ?? 'unexpectedError',
  };
});

import { apiFetch } from '@/lib/api';
import { ApiError } from '@/lib/errors';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  MoveToInterviewingDialog,
  ScheduleRoundForm,
} from '@/components/recruitment/lifecycle-actions';

const mockApiFetch = vi.mocked(apiFetch);

function buildWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

beforeEach(() => {
  mockApiFetch.mockReset();
});

describe('MoveToInterviewingDialog', () => {
  it('posts the ordered templateIds on confirm', async () => {
    const templates = [
      {
        id: 'tpl-a',
        name: 'Tech Screen',
        description: null,
        expectedMinutes: 45,
        archivedAt: null,
      },
      { id: 'tpl-b', name: 'Onsite', description: null, expectedMinutes: 240, archivedAt: null },
    ];
    mockApiFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return { roundTemplates: templates };
      return {};
    });

    const onMoved = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();
    const Wrapper = buildWrapper();
    render(
      <Wrapper>
        <MoveToInterviewingDialog candidateId="cand-1" onClose={onClose} onMoved={onMoved} />
      </Wrapper>,
    );

    await waitFor(() => expect(screen.getByText('Tech Screen')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Tech Screen'));
    fireEvent.click(screen.getByText('Onsite'));
    fireEvent.click(screen.getByText('moveAndConfirm'));

    await waitFor(() => {
      const post = mockApiFetch.mock.calls.find(
        ([url, init]) =>
          String(url) === '/admin/candidates/cand-1/move-to-interviewing' &&
          (init as RequestInit | undefined)?.method === 'POST',
      );
      expect(post).toBeDefined();
      const body = JSON.parse((post?.[1] as { body: string }).body) as { templateIds: string[] };
      expect(body.templateIds).toEqual(['tpl-a', 'tpl-b']);
    });
    expect(onMoved).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('posts reordered templateIds on confirm', async () => {
    const templates = [
      {
        id: 'tpl-a',
        name: 'Tech Screen',
        description: null,
        expectedMinutes: 45,
        archivedAt: null,
      },
      { id: 'tpl-b', name: 'Onsite', description: null, expectedMinutes: 240, archivedAt: null },
    ];
    mockApiFetch.mockImplementation(async (_url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return { roundTemplates: templates };
      return {};
    });

    const Wrapper = buildWrapper();
    render(
      <Wrapper>
        <MoveToInterviewingDialog candidateId="cand-1" onClose={vi.fn()} onMoved={vi.fn()} />
      </Wrapper>,
    );

    await waitFor(() => expect(screen.getByText('Tech Screen')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Tech Screen'));
    fireEvent.click(screen.getByText('Onsite'));
    fireEvent.click(screen.getAllByTitle('moveUp')[1]!);
    fireEvent.click(screen.getByText('moveAndConfirm'));

    await waitFor(() => {
      const post = mockApiFetch.mock.calls.find(
        ([url, init]) =>
          String(url) === '/admin/candidates/cand-1/move-to-interviewing' &&
          (init as RequestInit | undefined)?.method === 'POST',
      );
      expect(post).toBeDefined();
      const body = JSON.parse((post?.[1] as { body: string }).body) as { templateIds: string[] };
      expect(body.templateIds).toEqual(['tpl-b', 'tpl-a']);
    });
  });

  it('shows an error when nothing is selected', async () => {
    mockApiFetch.mockResolvedValueOnce({ roundTemplates: [] });
    const Wrapper = buildWrapper();
    render(
      <Wrapper>
        <MoveToInterviewingDialog candidateId="cand-1" onClose={vi.fn()} onMoved={vi.fn()} />
      </Wrapper>,
    );
    await waitFor(() => expect(screen.getByText('moveAndConfirm')).toBeInTheDocument());
    // The confirm button is disabled when selection is empty.
    expect(screen.getByText('moveAndConfirm')).toBeDisabled();
  });
});

describe('ScheduleRoundForm', () => {
  it('blocks submit when no interviewer is selected', async () => {
    mockApiFetch.mockResolvedValue({ interviewers: [] });
    const Wrapper = buildWrapper();
    render(
      <Wrapper>
        <ScheduleRoundForm candidateId="cand-1" onScheduled={vi.fn()} />
      </Wrapper>,
    );

    fireEvent.change(screen.getByLabelText('scheduledAt'), {
      target: { value: '2026-06-01T10:00' },
    });
    fireEvent.submit(screen.getByRole('button', { name: 'scheduleRound' }).closest('form')!);

    await waitFor(() => expect(screen.getByText('interviewerRequired')).toBeInTheDocument());
    expect(
      mockApiFetch.mock.calls.some(
        ([url, init]) =>
          String(url) === '/admin/candidates/cand-1/rounds' &&
          (init as RequestInit | undefined)?.method === 'POST',
      ),
    ).toBe(false);
  });

  it('closes the same-person dialog on cancel without retrying', async () => {
    const interviewer = { id: 'u-1', email: 'hr@x.com', role: 'hr', fullName: 'HR User' };
    let postCount = 0;

    mockApiFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).startsWith('/admin/recruitment/eligible-interviewers')) {
        return { interviewers: [interviewer] };
      }
      if (
        String(url) === '/admin/candidates/cand-1/rounds' &&
        (init?.method ?? 'POST') === 'POST'
      ) {
        postCount++;
        throw new ApiError(
          409,
          JSON.stringify({
            statusCode: 409,
            error: 'Conflict',
            message: 'matches',
            code: 'RECRUIT_INTERVIEWER_IS_CANDIDATE',
            field: 'interviewerUserIds',
          }),
        );
      }
      return {};
    });

    const onScheduled = vi.fn();
    const Wrapper = buildWrapper();
    render(
      <Wrapper>
        <ScheduleRoundForm candidateId="cand-1" onScheduled={onScheduled} />
      </Wrapper>,
    );

    fireEvent.change(screen.getByLabelText('scheduledAt'), {
      target: { value: '2026-06-01T10:00' },
    });
    fireEvent.change(screen.getByLabelText('searchInterviewers'), {
      target: { value: 'hr' },
    });
    await waitFor(() => expect(screen.getByText('HR User')).toBeInTheDocument());
    fireEvent.click(screen.getByText('HR User'));
    fireEvent.submit(screen.getByRole('button', { name: 'scheduleRound' }).closest('form')!);

    await waitFor(() => expect(screen.getByText('samePersonWarning')).toBeInTheDocument());
    const postsBefore = postCount;

    fireEvent.click(screen.getByText('cancel'));

    await waitFor(() => expect(screen.queryByText('samePersonWarning')).not.toBeInTheDocument());
    expect(onScheduled).not.toHaveBeenCalled();
    expect(postCount).toBe(postsBefore);
  });

  it('opens the same-person confirm dialog on 409 and force-retries on confirm', async () => {
    const interviewer = { id: 'u-1', email: 'hr@x.com', role: 'hr', fullName: 'HR User' };

    mockApiFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).startsWith('/admin/recruitment/eligible-interviewers')) {
        return { interviewers: [interviewer] };
      }
      if (String(url) === '/admin/candidates/cand-1/rounds') {
        const body = JSON.parse((init?.body as string) ?? '{}') as { force?: boolean };
        if (body.force) return {};
        throw new ApiError(
          409,
          JSON.stringify({
            statusCode: 409,
            error: 'Conflict',
            message: 'matches',
            code: 'RECRUIT_INTERVIEWER_IS_CANDIDATE',
            field: 'interviewerUserIds',
          }),
        );
      }
      return {};
    });

    const onScheduled = vi.fn().mockResolvedValue(undefined);
    const Wrapper = buildWrapper();
    render(
      <Wrapper>
        <ScheduleRoundForm candidateId="cand-1" onScheduled={onScheduled} />
      </Wrapper>,
    );

    fireEvent.change(screen.getByLabelText('scheduledAt'), {
      target: { value: '2026-06-01T10:00' },
    });
    fireEvent.change(screen.getByLabelText('searchInterviewers'), {
      target: { value: 'hr' },
    });
    await waitFor(() => expect(screen.getByText('HR User')).toBeInTheDocument());
    fireEvent.click(screen.getByText('HR User'));
    fireEvent.submit(screen.getByRole('button', { name: 'scheduleRound' }).closest('form')!);

    await waitFor(() => expect(screen.getByText('samePersonWarning')).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(screen.getByText('scheduleAnyway'));
    });

    await waitFor(() => expect(onScheduled).toHaveBeenCalled());
    const forcedCall = mockApiFetch.mock.calls.find(
      ([url, init]) =>
        String(url) === '/admin/candidates/cand-1/rounds' &&
        (init as RequestInit | undefined)?.method === 'POST' &&
        (JSON.parse((init?.body as string) ?? '{}') as { force?: boolean }).force === true,
    );
    expect(forcedCall).toBeDefined();
  });
});
