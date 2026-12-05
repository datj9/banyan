/**
 * Web tests for the slice-4 round-actions UI: feedback form posts the right
 * shape, and the HR outcome action surfaces the server's structured
 * RECRUIT_FEEDBACK_INCOMPLETE 409 as an inline banner.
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
  FeedbackForm,
  RoundActionsBar,
  type PanelMember,
} from '@/components/recruitment/round-actions';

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

describe('FeedbackForm', () => {
  it('posts the rating/recommendation payload to the feedback endpoint', async () => {
    mockApiFetch.mockResolvedValueOnce({});
    const onSubmitted = vi.fn().mockResolvedValue(undefined);
    const Wrapper = buildWrapper();
    render(
      <Wrapper>
        <FeedbackForm interviewId="int-1" onSubmitted={onSubmitted} />
      </Wrapper>,
    );

    fireEvent.change(screen.getByLabelText('rating'), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText('recommendation'), { target: { value: 'hire' } });
    fireEvent.submit(screen.getByRole('button', { name: 'submitFeedback' }).closest('form')!);

    await waitFor(() => {
      const call = mockApiFetch.mock.calls.find(
        ([url, init]) =>
          String(url) === '/admin/interviews/int-1/feedback' &&
          (init as RequestInit | undefined)?.method === 'POST',
      );
      expect(call).toBeDefined();
      const body = JSON.parse((call?.[1] as { body: string }).body);
      expect(body).toMatchObject({ rating: 5, recommendation: 'hire' });
    });
    expect(onSubmitted).toHaveBeenCalled();
  });
});

describe('RoundActionsBar', () => {
  const panel: PanelMember[] = [
    { id: 'p1', userId: 'u-int', excusedAt: null, excusedReason: null },
  ];

  it('surfaces RECRUIT_FEEDBACK_INCOMPLETE 409 as a localized banner', async () => {
    mockApiFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith('/feedback') && (init?.method ?? 'GET') === 'GET') {
        return { feedback: [] };
      }
      if (String(url).endsWith('/outcome')) {
        throw new ApiError(
          409,
          JSON.stringify({
            statusCode: 409,
            error: 'Conflict',
            message: 'pending',
            code: 'RECRUIT_FEEDBACK_INCOMPLETE',
          }),
        );
      }
      return {};
    });

    const Wrapper = buildWrapper();
    render(
      <Wrapper>
        <RoundActionsBar
          interviewId="int-1"
          candidateId="c-1"
          isHr
          panel={panel}
          onChanged={vi.fn()}
        />
      </Wrapper>,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /markPassed/ }));
    });
    await waitFor(() => expect(screen.getByText('outcomeBlockedIncomplete')).toBeInTheDocument());
  });

  it('hides itself when isHr is false', async () => {
    mockApiFetch.mockResolvedValueOnce({ feedback: [] });
    const Wrapper = buildWrapper();
    render(
      <Wrapper>
        <RoundActionsBar
          interviewId="int-1"
          candidateId="c-1"
          isHr={false}
          panel={panel}
          onChanged={vi.fn()}
        />
      </Wrapper>,
    );
    expect(screen.queryByText('roundActions')).toBeNull();
  });
});
