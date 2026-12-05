/**
 * Web tests for slice 7 reject + withdraw components.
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
import { RejectButton, WithdrawButton } from '@/components/recruitment/reject-withdraw-actions';

const mockApiFetch = vi.mocked(apiFetch);

beforeEach(() => {
  mockApiFetch.mockReset();
});

describe('RejectButton', () => {
  it('hides at terminal stages', () => {
    render(<RejectButton candidateId="c-1" stage="hired" onChanged={vi.fn()} />);
    expect(screen.queryByText('sendRejectLetter')).toBeNull();
  });

  it('confirms then POSTs reject on the happy path', async () => {
    mockApiFetch.mockResolvedValueOnce({});
    const onChanged = vi.fn().mockResolvedValue(undefined);
    render(<RejectButton candidateId="c-1" stage="interviewing" onChanged={onChanged} />);

    fireEvent.click(screen.getByText('sendRejectLetter'));
    // Two buttons share the text now (the trigger + the confirm in modal);
    // pick the confirm one.
    const modalButtons = screen.getAllByText('sendRejectLetter');
    await act(async () => {
      fireEvent.click(modalButtons[modalButtons.length - 1]!);
    });

    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(
      mockApiFetch.mock.calls.some(
        ([url, init]) =>
          String(url) === '/admin/candidates/c-1/reject' &&
          (init as RequestInit | undefined)?.method === 'POST',
      ),
    ).toBe(true);
  });

  it('prompts for override on RECRUIT_REJECT_NEEDS_OVERRIDE then retries', async () => {
    let call = 0;
    mockApiFetch.mockImplementation(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse((init?.body as string) ?? '{}') as { overrideReason?: string };
      call += 1;
      if (call === 1) {
        throw new ApiError(
          409,
          JSON.stringify({
            statusCode: 409,
            error: 'Conflict',
            message: 'needs override',
            code: 'RECRUIT_REJECT_NEEDS_OVERRIDE',
          }),
        );
      }
      // second call should include overrideReason
      expect(body.overrideReason).toBe('mutual decision');
      return {};
    });

    const onChanged = vi.fn().mockResolvedValue(undefined);
    render(<RejectButton candidateId="c-1" stage="interviewing" onChanged={onChanged} />);

    fireEvent.click(screen.getByText('sendRejectLetter'));
    let buttons = screen.getAllByText('sendRejectLetter');
    await act(async () => {
      fireEvent.click(buttons[buttons.length - 1]!);
    });

    await waitFor(() => expect(screen.getByText('rejectNeedsOverride')).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('rejectOverrideReason'), {
      target: { value: 'mutual decision' },
    });
    buttons = screen.getAllByText('sendRejectLetter');
    await act(async () => {
      fireEvent.click(buttons[buttons.length - 1]!);
    });
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('requires override reason before retrying reject', async () => {
    mockApiFetch.mockRejectedValueOnce(
      new ApiError(
        409,
        JSON.stringify({
          statusCode: 409,
          error: 'Conflict',
          message: 'needs override',
          code: 'RECRUIT_REJECT_NEEDS_OVERRIDE',
        }),
      ),
    );
    const onChanged = vi.fn().mockResolvedValue(undefined);
    render(<RejectButton candidateId="c-1" stage="interviewing" onChanged={onChanged} />);

    fireEvent.click(screen.getByText('sendRejectLetter'));
    let buttons = screen.getAllByText('sendRejectLetter');
    await act(async () => {
      fireEvent.click(buttons[buttons.length - 1]!);
    });

    await waitFor(() => expect(screen.getByText('rejectNeedsOverride')).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('rejectOverrideReason'), { target: { value: '   ' } });
    buttons = screen.getAllByText('sendRejectLetter');
    await act(async () => {
      fireEvent.click(buttons[buttons.length - 1]!);
    });

    expect(screen.getByText('reasonRequired')).toBeInTheDocument();
    expect(mockApiFetch).toHaveBeenCalledTimes(1);
    expect(onChanged).not.toHaveBeenCalled();
  });
});

describe('WithdrawButton', () => {
  it('disables at hired stage', () => {
    render(<WithdrawButton candidateId="c-1" stage="hired" onChanged={vi.fn()} />);
    const btn = screen.getByRole('button', { name: /withdrawCandidate/ });
    expect(btn).toBeDisabled();
  });

  it('disables at rejected stage', () => {
    render(<WithdrawButton candidateId="c-1" stage="rejected" onChanged={vi.fn()} />);
    expect(screen.getByRole('button', { name: /withdrawCandidate/ })).toBeDisabled();
  });

  it('disables at withdrawn stage', () => {
    render(<WithdrawButton candidateId="c-1" stage="withdrawn" onChanged={vi.fn()} />);
    expect(screen.getByRole('button', { name: /withdrawCandidate/ })).toBeDisabled();
  });

  it('requires a reason before POSTing', async () => {
    mockApiFetch.mockResolvedValueOnce({});
    const onChanged = vi.fn().mockResolvedValue(undefined);
    render(<WithdrawButton candidateId="c-1" stage="new" onChanged={onChanged} />);

    fireEvent.click(screen.getByRole('button', { name: /withdrawCandidate/ }));
    // Click confirm without a reason → inline error, no POST
    const confirm = screen.getAllByRole('button', { name: /withdrawCandidate/ }).at(-1)!;
    fireEvent.click(confirm);
    expect(screen.getByText('reasonRequired')).toBeInTheDocument();
    expect(mockApiFetch).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('reason'), { target: { value: 'changed mind' } });
    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: /withdrawCandidate/ }).at(-1)!);
    });
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(
      mockApiFetch.mock.calls.some(
        ([url, init]) =>
          String(url) === '/admin/candidates/c-1/withdraw' &&
          (init as RequestInit | undefined)?.method === 'POST',
      ),
    ).toBe(true);
  });
});
