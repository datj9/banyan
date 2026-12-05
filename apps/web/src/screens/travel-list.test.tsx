/**
 * Structural smoke tests for TravelList row layout.
 *
 * Verifies that the amount text lives in the same right-rail container
 * as the StatusBadge/cancel button, NOT inside the trip navigation button.
 * This guards against amount/button baseline misalignment regressions.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import React from 'react';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
}));

vi.mock('@/providers/ui-prefs', () => ({
  useT: () => (key: string) => key,
  useLang: () => 'en',
}));

vi.mock('@/lib/errors', () => ({
  getUserMessage: (_e: unknown, _t: unknown, fallback?: string) => fallback ?? 'error',
}));

vi.mock('@/lib/api', () => ({
  apiFetch: vi.fn(),
}));

vi.mock('@/providers/auth', () => ({
  useAuth: () => ({ user: null }),
}));

import { apiFetch } from '@/lib/api';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TravelList } from '@/screens/travel/travel';

const mockApiFetch = vi.mocked(apiFetch);

function buildWrapper() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
}

const TRIPS_RESPONSE = {
  trips: [
    {
      id: 'trip-1',
      destination: 'Hanoi',
      startDate: '2026-06-04',
      endDate: '2026-06-07',
      isInternational: false,
      currency: 'IDR',
      kmEstimate: null,
      status: 'pending',
      payoutAmount: null,
    },
  ],
};

const RATES_RESPONSE = {
  rates: [
    {
      id: 'r1',
      isInternational: false,
      leaveType: null,
      dailyRateAmount: '1000000',
      dailyRateCurrency: 'IDR',
      vehicleRateAmount: null,
      vehicleRateCurrency: null,
    },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  mockApiFetch.mockImplementation(((url: string) => {
    if (url === '/travel') return Promise.resolve(TRIPS_RESPONSE);
    if (url === '/travel/rates') return Promise.resolve(RATES_RESPONSE);
    return Promise.resolve({});
  }) as typeof apiFetch);
});

describe('TravelList — row layout: amount co-located with action buttons', () => {
  it('amount is NOT inside the trip navigation button', async () => {
    render(<TravelList />, { wrapper: buildWrapper() });

    await waitFor(() => expect(screen.getByText('Hanoi')).toBeDefined());

    // The navigation button should contain the destination and meta text
    const navButton = screen
      .getAllByRole('button')
      .find((btn) => btn.textContent?.includes('Hanoi') && btn.tagName === 'BUTTON');
    expect(navButton).toBeDefined();

    // Amount text should NOT live inside the nav button.
    // The button contains destination + meta text; the amount (formatted number or "—")
    // is in the sibling right rail. We check for the isolated "—" placeholder or a
    // formatted number pattern like "1.000.000". The button does legitimately contain
    // the currency code (e.g. "IDR") as part of the meta text, so exclude that.
    // We look for the standalone amount paragraph element directly.
    const amountEl = document.querySelector('p.font-bold.text-green-700');
    expect(amountEl).toBeDefined();
    // It must NOT be a descendant of the nav button
    expect(navButton?.contains(amountEl)).toBe(false);
  });

  it('amount and PENDING badge are siblings inside the same container', async () => {
    render(<TravelList />, { wrapper: buildWrapper() });

    await waitFor(() => expect(screen.getByText('Hanoi')).toBeDefined());

    // Find the PENDING badge text
    const badge = screen.getByText(/PENDING/i);
    // Find the amount element — it should be adjacent to the badge in the DOM
    const rail = badge.parentElement;
    expect(rail).toBeDefined();
    // The rail should also contain an amount-like element
    const hasAmount = Array.from(rail?.childNodes ?? []).some(
      (node) => node.textContent && /Rp|—/.test(node.textContent),
    );
    expect(hasAmount).toBe(true);
  });
});
