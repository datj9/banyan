/**
 * TravelNew — itemized breakdown editing.
 *
 * Verifies the simplified travel cost UX:
 *   1. Per-diem + vehicle rates render as a read-only allowance summary.
 *   2. The user can add/remove additional cost cards.
 *   3. Submitting still POSTs auto allowance + additional costs as breakdownItems.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({}),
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

vi.mock('@/lib/use-debounce', () => ({
  useDebounce: <T,>(value: T) => value,
}));

vi.mock('@/lib/currency', () => ({
  SUPPORTED_CURRENCIES: ['IDR', 'USD'],
  formatAmount: (amount: number, currency: string) => `${amount} ${currency}`,
}));

vi.mock('@/lib/reimbursement-currencies', () => ({
  REIMBURSEMENT_CURRENCIES: ['IDR', 'USD'],
}));

vi.mock('@/lib/date-format', () => ({
  formatDate: (iso: string) => iso,
  useDateFormat: () => 'iso',
}));

import { apiFetch } from '@/lib/api';
import { TravelNew } from '@/screens/travel/travel';

const mockApiFetch = vi.mocked(apiFetch);

function wrap() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

const RATES = {
  rates: [
    {
      id: 'r1',
      kind: 'domestic_daily',
      amount: 100_000,
      currency: 'IDR',
      active: true,
    },
    {
      id: 'r2',
      kind: 'vehicle_km',
      amount: 2_000,
      currency: 'IDR',
      active: true,
    },
  ],
};

const ME = { employee: { defaultPayoutCurrency: 'IDR' }, role: 'employee' };

function setupHandlers(captureBody?: (body: unknown) => void) {
  mockApiFetch.mockImplementation(((path: string, init?: { method?: string; body?: string }) => {
    if (path === '/employees/me') return Promise.resolve(ME);
    if (path === '/lookups/per-diem-rates') return Promise.resolve(RATES);
    if (path === '/travel' && init?.method === 'POST') {
      if (captureBody && init.body) captureBody(JSON.parse(init.body));
      return Promise.resolve({ trip: {}, workflowInstanceId: null });
    }
    if (path === '/travel/fx/preview-payout') {
      const body = init?.body ? JSON.parse(init.body) : {};
      const converted =
        body.originalCurrency === 'USD' && body.payoutCurrency === 'IDR'
          ? Number(body.originalAmount) * 16_000
          : Number(body.originalAmount);
      return Promise.resolve({ payoutAmount: converted, payoutCurrency: body.payoutCurrency });
    }
    return Promise.reject(new Error(`unexpected fetch: ${path}`));
  }) as typeof apiFetch);
}

async function fillCoreTripFields(container: HTMLElement) {
  fireEvent.change(screen.getByPlaceholderText('Hanoi, Jakarta, …'), {
    target: { value: 'Bali' },
  });
  // The two top-level date inputs in the create form are the only inputs of
  // type="date" rendered before any breakdown rows seed in — match them
  // directly by index.
  // Fill km first so we have a stable selector (the breakdown rows add more
  // placeholder="0" amount inputs after dates seed in).
  const kmInput = container.querySelector('input[inputmode="numeric"]') as HTMLInputElement;
  fireEvent.change(kmInput, { target: { value: '50' } });
  const dateInputs = Array.from(
    container.querySelectorAll('input[type="date"]'),
  ) as HTMLInputElement[];
  fireEvent.change(dateInputs[0]!, { target: { value: '2026-06-01' } });
  fireEvent.change(dateInputs[1]!, { target: { value: '2026-06-03' } });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('TravelNew — simplified cost breakdown', () => {
  it('shows auto-calculated per-diem + vehicle allowance summary once dates and km are filled', async () => {
    setupHandlers();
    const { container } = render(<TravelNew />, { wrapper: wrap() });

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith('/lookups/per-diem-rates');
    });

    await fillCoreTripFields(container);

    expect(screen.getByText('travelAutoAllowance')).toBeTruthy();
    expect(screen.getByText(/300000 IDR/)).toBeTruthy();
    expect(screen.getAllByText(/100000 IDR/).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByLabelText('removeBreakdownItem')).toBeNull();
  });

  it('lets the user add and remove additional cost cards', async () => {
    setupHandlers();
    const { container } = render(<TravelNew />, { wrapper: wrap() });

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith('/lookups/per-diem-rates');
    });

    await fillCoreTripFields(container);

    fireEvent.click(screen.getByLabelText('addBreakdownItem'));
    expect(screen.getAllByLabelText('removeBreakdownItem').length).toBe(1);

    fireEvent.click(screen.getAllByLabelText('removeBreakdownItem')[0]!);
    expect(screen.queryByLabelText('removeBreakdownItem')).toBeNull();
  });

  it('submits a POST /travel payload containing the breakdownItems array', async () => {
    let captured: unknown = null;
    setupHandlers((body) => {
      captured = body;
    });
    const { container } = render(<TravelNew />, { wrapper: wrap() });

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith('/lookups/per-diem-rates');
    });

    await fillCoreTripFields(container);

    fireEvent.click(screen.getByLabelText('addBreakdownItem'));
    const categoryInputs = screen.getAllByLabelText('breakdownCategory');
    const amountInputs = screen.getAllByLabelText('breakdownAmount');
    const lastIndex = categoryInputs.length - 1;
    fireEvent.change(categoryInputs[lastIndex]!, { target: { value: 'accommodation' } });
    fireEvent.change(amountInputs[lastIndex]!, { target: { value: '1500000' } });

    fireEvent.click(screen.getByRole('button', { name: 'submit' }));

    await waitFor(() => {
      expect(captured).toBeTruthy();
    });

    const body = captured as { breakdownItems?: Array<Record<string, unknown>> };
    expect(Array.isArray(body.breakdownItems)).toBe(true);
    expect(body.breakdownItems!.some((it) => it.category === 'per_diem')).toBe(true);
    expect(body.breakdownItems!.some((it) => it.category === 'personal_vehicle')).toBe(true);
    const accommodationItem = body.breakdownItems!.find((it) => it.category === 'accommodation');
    expect(accommodationItem).toBeDefined();
    expect(accommodationItem!.amount).toBe(1_500_000);
    expect(accommodationItem!.currency).toBe('IDR');
  });

  it('computes estimatedPayoutAmount as sum of breakdown items, converting each currency to payout currency', async () => {
    setupHandlers();
    const { container } = render(<TravelNew />, { wrapper: wrap() });

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith('/lookups/per-diem-rates');
    });

    await fillCoreTripFields(container);

    // Add a USD item: 10 USD * 16,000 = 160,000 IDR.
    fireEvent.click(screen.getByLabelText('addBreakdownItem'));
    const amountInputs = screen.getAllByLabelText('breakdownAmount');
    const currencyInputs = screen.getAllByLabelText('breakdownCurrency');
    const last = amountInputs.length - 1;
    fireEvent.change(currencyInputs[last]!, { target: { value: 'USD' } });
    fireEvent.change(amountInputs[last]!, { target: { value: '10' } });

    // Seeded IDR: 100_000 * 3 days = 300_000; vehicle 2_000 * 50 km = 100_000.
    // USD 10 → 160_000 IDR. Total = 560_000 IDR.
    await waitFor(() => {
      expect(screen.getByText(/560000 IDR/)).toBeTruthy();
    });

    const fxCalls = mockApiFetch.mock.calls.filter(
      ([path]) => path === '/travel/fx/preview-payout',
    );
    const usdCall = fxCalls.find(([, init]) => {
      const body = init?.body ? JSON.parse(init.body as string) : {};
      return body.originalCurrency === 'USD';
    });
    expect(usdCall).toBeDefined();
  });
});
