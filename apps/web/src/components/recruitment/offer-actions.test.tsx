/**
 * Web tests for slice 5 offer components.
 * Covers: SendOfferModal happy path + RECRUIT_OFFER_ROUNDS_PENDING banner,
 * OfferDetailPanel accept flow + delivery badge.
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
  SendOfferModal,
  OfferDetailPanel,
  type Offer,
} from '@/components/recruitment/offer-actions';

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

describe('SendOfferModal', () => {
  it('POSTs the offer payload and closes on success', async () => {
    mockApiFetch.mockResolvedValueOnce({ offer: { id: 'o-1' } });
    const onSent = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();
    const Wrapper = buildWrapper();
    render(
      <Wrapper>
        <SendOfferModal candidateId="c-1" onClose={onClose} onSent={onSent} />
      </Wrapper>,
    );

    fireEvent.change(screen.getByLabelText('offerSalary'), { target: { value: '100000000' } });
    fireEvent.change(screen.getByLabelText('offerStartDate'), { target: { value: '2026-07-01' } });
    fireEvent.submit(screen.getByRole('button', { name: 'sendOfferLetter' }).closest('form')!);

    await waitFor(() => expect(onSent).toHaveBeenCalled());
    const call = mockApiFetch.mock.calls.find(
      ([url, init]) =>
        String(url) === '/admin/candidates/c-1/offer' &&
        (init as RequestInit | undefined)?.method === 'POST',
    );
    expect(call).toBeDefined();
    const body = JSON.parse((call?.[1] as { body: string }).body);
    expect(body.salaryAmount).toBe(100000000);
    expect(body.salaryCurrency).toBe('IDR');
    expect(onClose).toHaveBeenCalled();
  });

  it('renders RECRUIT_OFFER_ROUNDS_PENDING as an inline banner', async () => {
    mockApiFetch.mockImplementation(async () => {
      throw new ApiError(
        409,
        JSON.stringify({
          statusCode: 409,
          error: 'Conflict',
          message: 'pending',
          code: 'RECRUIT_OFFER_ROUNDS_PENDING',
        }),
      );
    });
    const Wrapper = buildWrapper();
    render(
      <Wrapper>
        <SendOfferModal candidateId="c-1" onClose={vi.fn()} onSent={vi.fn()} />
      </Wrapper>,
    );

    fireEvent.change(screen.getByLabelText('offerSalary'), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('offerStartDate'), { target: { value: '2026-07-01' } });
    await act(async () => {
      fireEvent.submit(screen.getByRole('button', { name: 'sendOfferLetter' }).closest('form')!);
    });

    await waitFor(() => expect(screen.getByText('offerBlockedRoundsPending')).toBeInTheDocument());
  });
});

describe('OfferDetailPanel', () => {
  const offer: Offer = {
    id: 'o-1',
    candidateId: 'c-1',
    salaryAmount: '100000000',
    salaryCurrency: 'IDR',
    bonusAmount: '10000000',
    startDate: '2026-07-01',
    deliveryState: 'queued',
    declineReason: null,
    sentAt: '2026-05-16T00:00:00Z',
    acceptedAt: null,
    declinedAt: null,
    deliveredAt: null,
  };

  it('renders the delivery-state badge', () => {
    const Wrapper = buildWrapper();
    render(
      <Wrapper>
        <OfferDetailPanel candidateId="c-1" offer={offer} onChanged={vi.fn()} />
      </Wrapper>,
    );
    expect(screen.getByText('offerDelivery_queued')).toBeInTheDocument();
  });

  it('POSTs accept and triggers onChanged', async () => {
    mockApiFetch.mockResolvedValueOnce({});
    const onChanged = vi.fn().mockResolvedValue(undefined);
    const Wrapper = buildWrapper();
    render(
      <Wrapper>
        <OfferDetailPanel candidateId="c-1" offer={offer} onChanged={onChanged} />
      </Wrapper>,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /acceptOffer/ }));
    });
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(
      mockApiFetch.mock.calls.some(
        ([url, init]) =>
          String(url) === '/admin/candidates/c-1/offer/accept' &&
          (init as RequestInit | undefined)?.method === 'POST',
      ),
    ).toBe(true);
  });

  it('hides accept/decline buttons after accepted', () => {
    const accepted: Offer = { ...offer, acceptedAt: '2026-05-17T00:00:00Z' };
    const Wrapper = buildWrapper();
    render(
      <Wrapper>
        <OfferDetailPanel candidateId="c-1" offer={accepted} onChanged={vi.fn()} />
      </Wrapper>,
    );
    expect(screen.queryByRole('button', { name: /acceptOffer/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /declineOffer/ })).toBeNull();
  });
});
