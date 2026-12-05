/**
 * Component tests for ReimbNew and ReimbDetail (HR-23 additions):
 *   1. Currency selector only lists REIMBURSEMENT_CURRENCIES (IDR, USD, VND)
 *   2. Amount "0" blocks the Next button (canContinue guard)
 *   3. Empty amount blocks the Next button
 *   4. Valid positive amount enables the Next button
 *   5. (HR-23) convertedAmount is always shown on detail view when != null
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({ id: 'claim-123' }),
}));

vi.mock('@/providers/ui-prefs', () => ({
  useT: () => (key: string) => key,
  useLang: () => 'en',
  useViewMode: () => 'card',
}));

vi.mock('@/lib/errors', () => ({
  getUserMessage: (_e: unknown, _t: unknown, fallback?: string) => fallback ?? 'error',
}));

const authMock = vi.hoisted(() => ({
  user: null as { id: string; email: string; role: string; extraRoles?: string[] } | null,
}));
vi.mock('@/providers/auth', () => ({
  useAuth: () => ({ user: authMock.user }),
}));

vi.mock('@/lib/api', () => ({
  apiFetch: vi.fn(),
  getAccessToken: () => null,
}));

vi.mock('@/lib/categories', () => ({
  useClaimCategories: () => ({
    data: {
      categories: [
        {
          id: 'cat-1',
          code: 'meals',
          nameEn: 'Meals',
          nameId: 'Makan',
          color: '#22c55e',
          sortOrder: 0,
          active: true,
        },
      ],
    },
    isLoading: false,
  }),
  findByCode: (_cats: unknown, _code: string) => ({
    id: 'cat-1',
    code: 'meals',
    nameEn: 'Meals',
    nameId: 'Makan',
    color: '#22c55e',
    sortOrder: 0,
    active: true,
  }),
  nameFor: () => 'Meals',
}));

vi.mock('@/components/receipt-scanner', () => ({
  ReceiptScanner: () => <div data-testid="receipt-scanner-mock" />,
}));
vi.mock('@/components/reimbursement/draft-actions', () => ({
  DraftActions: () => <div data-testid="draft-actions" />,
}));
vi.mock('@/components/reimbursement/change-requested-actions', () => ({
  ChangeRequestedActions: () => <div data-testid="change-requested-actions" />,
}));
vi.mock('@/components/reimbursement/mark-paid-action', () => ({
  MarkPaidAction: () => <div data-testid="mark-paid-action" />,
}));
vi.mock('@/components/reimbursement/receipts-list', () => ({
  ReceiptsList: () => <div data-testid="receipts-list" />,
}));
vi.mock('@/components/status-badge', () => ({
  StatusBadge: ({ status }: { status: string }) => <span data-testid="status-badge">{status}</span>,
}));
vi.mock('@/components/category-chip', () => ({
  CategoryChip: () => <div data-testid="category-chip" />,
}));
vi.mock('@/components/workflow-progress', () => ({
  WorkflowProgress: () => <div data-testid="workflow-progress" />,
}));
vi.mock('@/lib/currency', () => ({
  formatAmount: (amount: number, currency: string) => `${amount} ${currency}`,
  currencyDecimalPlaces: (currency: string) =>
    currency === 'IDR' || currency === 'VND' || currency === 'JPY' || currency === 'KRW' ? 0 : 2,
}));

import { apiFetch, type User } from '@/lib/api';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ReimbNew, ReimbDetail, ReimbList } from '@/screens/reimbursement/reimbursement';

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
  vi.clearAllMocks();
  // Cost centers query called by step 2
  mockApiFetch.mockResolvedValue({ costCenters: [] });
});

afterEach(() => {
  vi.useRealTimers();
});

/**
 * Helper: render ReimbNew and navigate to step 2 by selecting a category and
 * clicking Next. Returns after the currency select is visible.
 */
async function renderAtStep2() {
  render(<ReimbNew />, { wrapper: buildWrapper() });
  // Wait for category to appear and click it
  const catButton = await screen.findByText('Meals');
  fireEvent.click(catButton.closest('button') ?? catButton);
  // Click Next to go to step 2
  const nextBtn = screen.getByRole('button', { name: 'next' });
  fireEvent.click(nextBtn);
  // Wait until the currency select is in the DOM
  await waitFor(() => {
    expect(screen.getByRole('combobox', { name: 'currency' })).toBeDefined();
  });
}

interface MockApiClaim {
  id: string;
  employeeId: string;
  category: string;
  amountIdr: number;
  currency: string;
  description: string | null;
  status: string;
  submittedAt: string;
  convertedAmount?: string | null;
  convertedCurrency?: string | null;
  originalAmount?: string | null;
  originalCurrency?: string | null;
}

interface MockApiEmployee {
  id: string;
  fullName: string;
  email: string;
  employeeCode: string;
  costCenterId: string | null;
  costCenterName: string | null;
}

function buildDetailWrapper() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

function renderDetailWithClaim(
  claim: MockApiClaim,
  employee: MockApiEmployee | null = null,
  meId = 'emp-other',
  meOverrides: { role?: User['role']; extraRoles?: User['role'][] } = {},
) {
  mockApiFetch.mockImplementation((url: string) => {
    if (
      typeof url === 'string' &&
      url.includes('/reimbursement/') &&
      !url.includes('/cancel') &&
      !url.includes('/files')
    ) {
      return Promise.resolve({ claim, employee });
    }
    if (typeof url === 'string' && url.includes('/files/')) {
      return Promise.resolve({ files: [] });
    }
    if (typeof url === 'string' && url.includes('/admin/claim-categories')) {
      return Promise.resolve({ categories: [] });
    }
    if (typeof url === 'string' && url.includes('/employees/me')) {
      return Promise.resolve({
        employee: { id: meId },
        role: meOverrides.role ?? 'employee',
        extraRoles: meOverrides.extraRoles ?? [],
      });
    }
    return Promise.resolve({});
  });

  return render(<ReimbDetail />, { wrapper: buildDetailWrapper() });
}

describe('ReimbNew — step 1 category selection', () => {
  it('renders selectCategory heading', () => {
    render(<ReimbNew />, { wrapper: buildWrapper() });
    expect(screen.getByText('selectCategory')).toBeDefined();
  });

  it('renders claim wizard step labels', () => {
    render(<ReimbNew />, { wrapper: buildWrapper() });
    // Step labels should be visible (mock returns i18n key)
    expect(screen.getByText('1. claimStepCategory')).toBeDefined();
    expect(screen.getByText('2. claimStepDetails')).toBeDefined();
    expect(screen.getByText('3. claimStepReview')).toBeDefined();
  });
});

describe('ReimbNew — step 2 currency selector allowlist (BLOCKING fix #1)', () => {
  it('currency select contains only IDR, USD, VND', async () => {
    await renderAtStep2();
    const select = screen.getByRole('combobox', { name: 'currency' }) as HTMLSelectElement;
    const options = Array.from(select.options).map((o) => o.value);
    expect(options).toEqual(['IDR', 'USD', 'VND']);
  });

  it('currency select does NOT contain SGD, EUR, JPY', async () => {
    await renderAtStep2();
    const select = screen.getByRole('combobox', { name: 'currency' }) as HTMLSelectElement;
    const options = Array.from(select.options).map((o) => o.value);
    expect(options).not.toContain('SGD');
    expect(options).not.toContain('EUR');
    expect(options).not.toContain('JPY');
  });
});

describe('ReimbNew — amount validation (BLOCKING fix #2)', () => {
  it('shows inline errors when clicking Next on details step with missing amount/date/merchant', async () => {
    await renderAtStep2();
    // Click the Next button (now named 'nextReceiptReview') without filling any fields
    const nextBtn = screen.getByRole('button', { name: 'nextReceiptReview' });
    fireEvent.click(nextBtn);
    // Should show error messages and stay on step 2
    expect(screen.getByText('errorAmountInvalid')).toBeDefined();
    expect(screen.getByText('errorClaimDateRequired')).toBeDefined();
    expect(screen.getByText('errorMerchantRequired')).toBeDefined();
    // Currency combobox should still be present (still step 2)
    expect(screen.getByRole('combobox', { name: 'currency' })).toBeDefined();
  });

  it('clears date and merchant errors as user edits fields', async () => {
    await renderAtStep2();
    // Click next to trigger errors
    const nextBtn = screen.getByRole('button', { name: 'nextReceiptReview' });
    fireEvent.click(nextBtn);
    // Errors should be visible
    expect(screen.getByText('errorClaimDateRequired')).toBeDefined();
    expect(screen.getByText('errorMerchantRequired')).toBeDefined();

    // Fix date
    const dateInput = document.querySelector('input[type="date"]') as HTMLInputElement;
    fireEvent.change(dateInput, { target: { value: '2026-06-01' } });
    // Error should disappear
    expect(screen.queryByText('errorClaimDateRequired')).toBeNull();

    // Fix merchant
    const merchantInput = document.querySelector(
      'input[placeholder="e.g. Bluebird"]',
    ) as HTMLInputElement;
    fireEvent.change(merchantInput, { target: { value: 'Taxi' } });
    // Error should disappear
    expect(screen.queryByText('errorMerchantRequired')).toBeNull();
  });

  it('advances to review step when amount date merchant valid', async () => {
    await renderAtStep2();
    // Fill in all required fields
    const amountInput = document.querySelector('input[inputmode="numeric"]') as HTMLInputElement;
    fireEvent.change(amountInput, { target: { value: '50000' } });
    const dateInput = document.querySelector('input[type="date"]') as HTMLInputElement;
    fireEvent.change(dateInput, { target: { value: '2026-06-01' } });
    const merchantInput = document.querySelector(
      'input[placeholder="e.g. Bluebird"]',
    ) as HTMLInputElement;
    fireEvent.change(merchantInput, { target: { value: 'Taxi' } });

    // Click nextReceiptReview button
    const nextBtn = screen.getByRole('button', { name: 'nextReceiptReview' });
    fireEvent.click(nextBtn);

    // Should advance to step 3 (reviewSubmit section visible)
    await waitFor(() => {
      expect(screen.getByText('reviewSubmit')).toBeDefined();
    });
  });
});

describe('ReimbDetail — requester metadata and layout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows requester and cost center even when the viewer owns the claim', async () => {
    renderDetailWithClaim(
      {
        id: 'claim-owner',
        employeeId: 'emp-alice',
        category: 'meals',
        amountIdr: 500000,
        currency: 'IDR',
        description: 'Team lunch',
        status: 'pending',
        submittedAt: '2026-01-15T10:00:00Z',
      },
      {
        id: 'emp-alice',
        fullName: 'Alice Example',
        email: 'alice@example.test',
        employeeCode: 'RKS-A1B2',
        costCenterId: 'cc-ops',
        costCenterName: 'Operations',
      },
      'emp-alice',
    );

    await waitFor(() => {
      expect(screen.getByText('submittedBy')).toBeDefined();
      expect(screen.getByText('Alice Example (RKS-A1B2)')).toBeDefined();
      expect(screen.getByText('costCenter')).toBeDefined();
      expect(screen.getByText('Operations')).toBeDefined();
    });
  });

  it('renders long descriptions in a wrapping row value', async () => {
    const longDescription = 'A very long reimbursement description '.repeat(12).trim();
    renderDetailWithClaim({
      id: 'claim-long-description',
      employeeId: 'emp-alice',
      category: 'meals',
      amountIdr: 500000,
      currency: 'IDR',
      description: longDescription,
      status: 'pending',
      submittedAt: '2026-01-15T10:00:00Z',
    });

    const value = await screen.findByText(longDescription);
    expect(value.className).toContain('break-words');
    expect(value.className).not.toContain('truncate');
  });
});

describe('ReimbDetail — convertedAmount always visible (HR-23 US-4 AC-2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows convertedAmount when claim has convertedAmount and convertedCurrency', async () => {
    renderDetailWithClaim({
      id: 'claim-1',
      employeeId: 'emp-1',
      category: 'meals',
      amountIdr: 500000,
      currency: 'USD',
      description: 'Team lunch',
      status: 'approved',
      submittedAt: '2026-01-15T10:00:00Z',
      convertedAmount: '7750000',
      convertedCurrency: 'IDR',
    });

    await waitFor(() => {
      expect(screen.getByText(/convertedAmount/)).toBeDefined();
    });
  });

  it('shows convertedAmount when claim status is draft (not just approved)', async () => {
    renderDetailWithClaim({
      id: 'claim-2',
      employeeId: 'emp-1',
      category: 'meals',
      amountIdr: 100,
      currency: 'USD',
      description: null,
      status: 'draft',
      submittedAt: '2026-01-15T10:00:00Z',
      convertedAmount: '1550000',
      convertedCurrency: 'IDR',
    });

    await waitFor(() => {
      expect(screen.getByText(/convertedAmount/)).toBeDefined();
    });
  });

  it('shows convertedAmount when claim status is pending', async () => {
    renderDetailWithClaim({
      id: 'claim-3',
      employeeId: 'emp-1',
      category: 'transport',
      amountIdr: 50,
      currency: 'USD',
      description: null,
      status: 'pending',
      submittedAt: '2026-01-15T10:00:00Z',
      convertedAmount: '775000',
      convertedCurrency: 'IDR',
    });

    await waitFor(() => {
      expect(screen.getByText(/convertedAmount/)).toBeDefined();
    });
  });

  it('does NOT show convertedAmount row when convertedAmount is null', async () => {
    renderDetailWithClaim({
      id: 'claim-4',
      employeeId: 'emp-1',
      category: 'meals',
      amountIdr: 500000,
      currency: 'IDR',
      description: null,
      status: 'approved',
      submittedAt: '2026-01-15T10:00:00Z',
      convertedAmount: null,
      convertedCurrency: null,
    });

    // Wait for data to load, then check
    await waitFor(() => {
      expect(screen.getByTestId('status-badge')).toBeDefined();
    });

    expect(screen.queryByText(/convertedAmount/)).toBeNull();
  });
});

describe('ReimbNew — fx preview is debounced (forex spam prevention)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockApiFetch.mockResolvedValue({ costCenters: [] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /**
   * Navigate to step 2 with real timers so waitFor / findBy work.
   * Returns element references for further interaction.
   */
  async function navigateToStep2() {
    render(<ReimbNew />, { wrapper: buildWrapper() });
    const catButton = await screen.findByText('Meals');
    fireEvent.click(catButton.closest('button') ?? catButton);
    fireEvent.click(screen.getByRole('button', { name: 'next' }));
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'currency' })).toBeDefined();
    });
    const amountInput = document.querySelector('input[inputmode="numeric"]') as HTMLInputElement;
    const payoutSelect = document.querySelector(
      'select[aria-label="payoutCurrency"]',
    ) as HTMLSelectElement;
    return { amountInput, payoutSelect };
  }

  it('fires only one preview call after rapid amount changes (debounce collapses multiple inputs)', async () => {
    // Use real timers — we let react-query run naturally and assert on final call count.
    const { amountInput, payoutSelect } = await navigateToStep2();

    // Set payout to USD so the preview is enabled
    fireEvent.change(payoutSelect, { target: { value: 'USD' } });
    mockApiFetch.mockClear();

    // Simulate rapid typing: 100, 200, 300 in quick succession (no delay between)
    fireEvent.change(amountInput, { target: { value: '100' } });
    fireEvent.change(amountInput, { target: { value: '200' } });
    fireEvent.change(amountInput, { target: { value: '300' } });

    // After the debounce window elapses (600ms > 500ms), verify:
    // - only one preview call was made (not three)
    // - it carried the final value '300', not an intermediate value
    await waitFor(
      () => {
        const previewCalls = mockApiFetch.mock.calls.filter(
          ([url]: [unknown]) =>
            typeof url === 'string' && url.includes('/reimbursement/fx/preview-payout'),
        );
        expect(previewCalls.length).toBeGreaterThan(0);
        const lastBody = JSON.parse(
          (previewCalls[previewCalls.length - 1][1] as { body: string }).body,
        );
        expect(lastBody.originalAmount).toBe(300);
      },
      { timeout: 1500 },
    );

    // Assert exactly one preview call — not three
    const previewCallsFinal = mockApiFetch.mock.calls.filter(
      ([url]: [unknown]) =>
        typeof url === 'string' && url.includes('/reimbursement/fx/preview-payout'),
    );
    expect(previewCallsFinal).toHaveLength(1);
  });

  it('does not call preview immediately when payoutCurrency is changed, only after debounce settles', async () => {
    // Use real timers — navigate to step 2 and set a valid amount first.
    const { amountInput, payoutSelect } = await navigateToStep2();

    fireEvent.change(amountInput, { target: { value: '100000' } });
    mockApiFetch.mockClear();

    // Change payout currency to VND — preview should NOT fire before debounce elapses
    fireEvent.change(payoutSelect, { target: { value: 'VND' } });

    // Immediately after: no preview call yet
    const callCountImmediate = mockApiFetch.mock.calls.filter(
      ([url]: [unknown]) =>
        typeof url === 'string' && url.includes('/reimbursement/fx/preview-payout'),
    ).length;
    expect(callCountImmediate).toBe(0);

    // After debounce settles: exactly one preview call with the correct currency
    await waitFor(
      () => {
        const previewCalls = mockApiFetch.mock.calls.filter(
          ([url]: [unknown]) =>
            typeof url === 'string' && url.includes('/reimbursement/fx/preview-payout'),
        );
        expect(previewCalls.length).toBe(1);
        const body = JSON.parse((previewCalls[0][1] as { body: string }).body);
        expect(body.payoutCurrency).toBe('VND');
        expect(body.originalAmount).toBe(100000);
      },
      { timeout: 1500 },
    );
  });
});

describe('ReimbDetail — Mark as Paid honours extraRoles', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows Mark as Paid when primary role is employee but extraRoles includes finance', async () => {
    renderDetailWithClaim(
      {
        id: 'claim-approved',
        employeeId: 'emp-alice',
        category: 'meals',
        amountIdr: 500000,
        currency: 'IDR',
        description: null,
        status: 'approved',
        submittedAt: '2026-01-15T10:00:00Z',
      },
      null,
      'emp-finance',
      { role: 'employee', extraRoles: ['finance'] },
    );

    await waitFor(() => {
      expect(screen.getByTestId('mark-paid-action')).toBeDefined();
    });
  });

  it('hides Mark as Paid for plain employee with no finance extra role', async () => {
    renderDetailWithClaim(
      {
        id: 'claim-approved',
        employeeId: 'emp-alice',
        category: 'meals',
        amountIdr: 500000,
        currency: 'IDR',
        description: null,
        status: 'approved',
        submittedAt: '2026-01-15T10:00:00Z',
      },
      null,
      'emp-other',
      { role: 'employee', extraRoles: [] },
    );

    await waitFor(() => {
      expect(screen.getByTestId('status-badge')).toBeDefined();
    });
    expect(screen.queryByTestId('mark-paid-action')).toBeNull();
  });
});

describe('ReimbDetail — Cancel honours extraRoles', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows Cancel to a non-owner whose extraRoles include hr', async () => {
    renderDetailWithClaim(
      {
        id: 'claim-pending',
        employeeId: 'emp-alice',
        category: 'meals',
        amountIdr: 500000,
        currency: 'IDR',
        description: null,
        status: 'pending',
        submittedAt: '2026-01-15T10:00:00Z',
      },
      null,
      'emp-bob',
      { role: 'employee', extraRoles: ['hr'] },
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'cancelClaim' })).toBeDefined();
    });
  });

  it('hides Cancel from a non-owner employee with no extra roles', async () => {
    renderDetailWithClaim(
      {
        id: 'claim-pending',
        employeeId: 'emp-alice',
        category: 'meals',
        amountIdr: 500000,
        currency: 'IDR',
        description: null,
        status: 'pending',
        submittedAt: '2026-01-15T10:00:00Z',
      },
      null,
      'emp-bob',
      { role: 'employee', extraRoles: [] },
    );

    await waitFor(() => {
      expect(screen.getByTestId('status-badge')).toBeDefined();
    });
    expect(screen.queryByRole('button', { name: 'cancelClaim' })).toBeNull();
  });
});

describe('ReimbList — finance awaiting-payment tab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    authMock.user = null;
  });

  it('shows the Awaiting Payment tab for a finance user', () => {
    authMock.user = { id: 'u1', email: 'fin@example.com', role: 'finance', extraRoles: [] };
    mockApiFetch.mockResolvedValue({ claims: [] });
    render(<ReimbList />, { wrapper: buildWrapper() });
    expect(screen.getByText('tabAwaitingPayment')).toBeDefined();
    expect(screen.getByText('tabMine')).toBeDefined();
  });

  it('does NOT show the tab strip for a plain employee', () => {
    authMock.user = { id: 'u2', email: 'emp@example.com', role: 'employee', extraRoles: [] };
    mockApiFetch.mockResolvedValue({ claims: [] });
    render(<ReimbList />, { wrapper: buildWrapper() });
    expect(screen.queryByText('tabAwaitingPayment')).toBeNull();
  });

  it('shows the tab when finance is held only via extraRoles', () => {
    authMock.user = {
      id: 'u3',
      email: 'mgr@example.com',
      role: 'manager',
      extraRoles: ['finance'],
    };
    mockApiFetch.mockResolvedValue({ claims: [] });
    render(<ReimbList />, { wrapper: buildWrapper() });
    expect(screen.getByText('tabAwaitingPayment')).toBeDefined();
  });

  it('fetches the queue and lists other employees claims when the tab is selected', async () => {
    authMock.user = { id: 'u1', email: 'fin@example.com', role: 'finance', extraRoles: [] };
    mockApiFetch.mockImplementation((url: string) => {
      if (url === '/reimbursement/queue/awaiting-payment') {
        return Promise.resolve({
          claims: [
            {
              id: 'claim-aaaa1111',
              employeeId: 'emp-alice',
              category: 'meals',
              amountIdr: 1200000,
              currency: 'IDR',
              description: 'Lunch',
              status: 'approved',
              submittedAt: '2026-01-15T10:00:00Z',
              employeeName: 'Alice Example',
              employeeCode: 'RKS-A1B2',
            },
          ],
        });
      }
      return Promise.resolve({ claims: [] });
    });

    render(<ReimbList />, { wrapper: buildWrapper() });
    fireEvent.click(screen.getByText('tabAwaitingPayment'));

    await waitFor(() => {
      expect(screen.getByText(/Alice Example/)).toBeDefined();
    });
    expect(
      mockApiFetch.mock.calls.some(([url]) => url === '/reimbursement/queue/awaiting-payment'),
    ).toBe(true);
  });
});
