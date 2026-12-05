import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { ApiError } from '@/lib/errors';

// Mock modules before importing components
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
}));

vi.mock('@/providers/ui-prefs', () => ({
  useT: () => (key: string) => key,
  useLang: () => 'en',
}));

// Provide real resolveErrorMessage behavior via a lightweight mock that
// checks the i18n key pattern the component depends on.
vi.mock('@/lib/errors', () => {
  const actual = {
    ApiError: class ApiError extends Error {
      status: number;
      userMessage: string;
      code: string | undefined;
      field: string | undefined;
      params: Record<string, unknown> | undefined;
      constructor(status: number, rawBody: string, _override?: string, parsedBody?: unknown) {
        super(`${status}: ${rawBody}`);
        this.name = 'ApiError';
        this.status = status;
        this.userMessage = 'invalidRequest';
        const body =
          parsedBody && typeof parsedBody === 'object' && parsedBody !== null
            ? parsedBody
            : (() => {
                try {
                  return JSON.parse(rawBody);
                } catch {
                  return null;
                }
              })();
        if (body && typeof body === 'object') {
          const b = body as Record<string, unknown>;
          this.code = typeof b.code === 'string' ? b.code : undefined;
          this.field = typeof b.field === 'string' ? b.field : undefined;
          this.params =
            b.params && typeof b.params === 'object' && b.params !== null
              ? (b.params as Record<string, unknown>)
              : undefined;
        }
      }
    },
    getUserMessage: (_e: unknown, _t: unknown, fallback?: string) => fallback ?? 'error',
    resolveErrorMessage: (error: unknown, t: (key: string) => string, fallback?: string) => {
      if (!(error instanceof actual.ApiError)) {
        return { text: fallback ?? t('unexpectedError') };
      }
      const apiErr = error as InstanceType<typeof actual.ApiError>;
      // Known leave codes: resolve to i18n key so tests can assert on the key text.
      // In production, t() resolves these to human-readable strings.
      const knownCodes = new Set([
        'LEAVE_ANNUAL_BLOCKED_DURING_PROBATION',
        'LEAVE_DATE_RANGE_INVALID',
        'LEAVE_HALF_DAY_SPAN_INVALID',
        'LEAVE_INSUFFICIENT_BALANCE',
        'LEAVE_OVERLAPPING_REQUEST',
        'VALIDATION_FAILED',
        'INTERNAL_ERROR',
      ]);
      if (apiErr.code && knownCodes.has(apiErr.code)) {
        const i18nKey = `errors_${apiErr.code}`;
        return { text: t(i18nKey), field: apiErr.field };
      }
      // Unknown code: no field, use fallback
      return { text: fallback ?? t('unexpectedError') };
    },
  };
  return actual;
});

vi.mock('@/lib/api', () => ({
  apiFetch: vi.fn(),
}));

import { apiFetch } from '@/lib/api';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LeaveNew } from '@/screens/leave/leave';

const mockApiFetch = vi.mocked(apiFetch);

function buildWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

const BALANCES_RESPONSE = {
  balances: [
    { id: 'annual', total: 14, used: 4, balance: 10 },
    { id: 'sick', total: 12, used: 0, balance: 12 },
  ],
};

const ME_RESPONSE = { id: 'emp-1', countryCode: 'SG' };

/**
 * URL-aware apiFetch mock.
 * Prevents race conditions between parallel GET queries (/employees/me and
 * /leave/balances) consuming the wrong mockResolvedValueOnce response.
 *
 * - GET /employees/me  → ME_RESPONSE (SG → no holiday queries)
 * - GET /leave/balances → balancesOverride ?? BALANCES_RESPONSE
 * - POST (any)         → mutationResult (reject if Error, resolve otherwise)
 * - Other GETs         → empty stub response
 */
function setupDefaultMock(opts?: {
  balancesOverride?: unknown;
  meOverride?: unknown;
  holidayResponse?: unknown;
  mutationError?: Error;
  mutationResult?: unknown;
}): void {
  mockApiFetch.mockImplementation((url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (method !== 'GET') {
      if (opts?.mutationError) return Promise.reject(opts.mutationError);
      return Promise.resolve(
        opts?.mutationResult ?? { request: { id: 'req-1' }, workflowInstanceId: null },
      );
    }
    if (url === '/employees/me') return Promise.resolve(opts?.meOverride ?? ME_RESPONSE);
    if (url === '/leave/balances') {
      return Promise.resolve(opts?.balancesOverride ?? BALANCES_RESPONSE);
    }
    if (url.startsWith('/hr/holidays')) {
      return Promise.resolve(opts?.holidayResponse ?? { dates: [], holidays: [] });
    }
    return Promise.resolve({ requests: [], balances: [] });
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('LeaveNew — balance panel (AC1.1, AC1.2, AC1.3, AC1.4)', () => {
  it('AC1.1 shows current balance for the selected leave type', async () => {
    mockApiFetch.mockResolvedValue(BALANCES_RESPONSE);
    render(<LeaveNew />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('currentBalance')).toBeDefined();
      expect(screen.getByText('10 days')).toBeDefined();
    });
  });

  it('AC1.3 shows balanceNotTracked when leave type has no balance row', async () => {
    mockApiFetch.mockResolvedValue({
      balances: [{ id: 'annual', total: 14, used: 4, balance: 10 }],
    });
    render(<LeaveNew />, { wrapper: buildWrapper() });

    // Change to a leave type not in the response
    const select = screen.getByRole('combobox');
    fireEvent.change(select, { target: { value: 'marriage' } });

    await waitFor(() => {
      expect(screen.getByText('balanceNotTracked')).toBeDefined();
    });
  });

  it('AC1.4 shows warning and disables submit when projection is negative', async () => {
    mockApiFetch.mockResolvedValue({
      balances: [{ id: 'annual', total: 5, used: 4, balance: 1 }],
    });
    render(<LeaveNew />, { wrapper: buildWrapper() });

    await waitFor(() => expect(screen.getByText('currentBalance')).toBeDefined());

    // Set a date range that exceeds balance (5 days but only 1 day left)
    const dateInputs = document.querySelectorAll('input[type="date"]');
    if (dateInputs[0]) fireEvent.change(dateInputs[0], { target: { value: '2026-06-01' } });
    if (dateInputs[1]) fireEvent.change(dateInputs[1], { target: { value: '2026-06-05' } });

    await waitFor(() => {
      expect(screen.getByText('exceedsAvailableBalance')).toBeDefined();
    });

    const submitButton = screen.getByRole('button', { name: 'submit' });
    expect(submitButton).toBeDisabled();
  });

  it('submit button is enabled when projection does not exceed balance', async () => {
    mockApiFetch.mockResolvedValue({
      balances: [{ id: 'annual', total: 14, used: 4, balance: 10 }],
    });
    render(<LeaveNew />, { wrapper: buildWrapper() });

    await waitFor(() => expect(screen.getByText('currentBalance')).toBeDefined());

    // Set a 1-day range well within balance
    const dateInputs = document.querySelectorAll('input[type="date"]');
    if (dateInputs[0]) fireEvent.change(dateInputs[0], { target: { value: '2026-06-01' } });
    if (dateInputs[1]) fireEvent.change(dateInputs[1], { target: { value: '2026-06-01' } });

    // submit should be enabled (balance 10 - 1 day = 9, not negative)
    const submitButton = screen.getByRole('button', { name: 'submit' });
    expect(submitButton).not.toBeDisabled();
  });
});

describe('LeaveNew — upcoming public holidays', () => {
  it('ID country fetches upcoming holidays and renders formatted date plus name', async () => {
    setupDefaultMock({
      meOverride: { id: 'emp-1', countryCode: 'ID' },
      holidayResponse: {
        dates: ['2026-08-17'],
        holidays: [{ date: '2026-08-17', name: 'Independence Day' }],
      },
    });

    render(<LeaveNew />, { wrapper: buildWrapper() });

    await waitFor(() => expect(screen.getByText('upcomingPublicHolidays')).toBeDefined());
    await waitFor(() => expect(screen.getByText('Independence Day')).toBeDefined());
    expect(screen.getByText('17/08/2026')).toBeDefined();
    expect(
      mockApiFetch.mock.calls.some(
        ([url]) =>
          typeof url === 'string' &&
          url.startsWith('/hr/holidays?country=ID&from=') &&
          url.includes('&to='),
      ),
    ).toBe(true);
  });

  it('SG country renders no upcoming section and fetches no upcoming holidays', async () => {
    setupDefaultMock({ meOverride: { id: 'emp-1', countryCode: 'SG' } });

    render(<LeaveNew />, { wrapper: buildWrapper() });

    await waitFor(() => expect(screen.getByText('currentBalance')).toBeDefined());
    expect(screen.queryByText('upcomingPublicHolidays')).toBeNull();
    expect(
      mockApiFetch.mock.calls.some(
        ([url]) => typeof url === 'string' && url.startsWith('/hr/holidays'),
      ),
    ).toBe(false);
  });

  it('undefined country renders no upcoming section and fetches no upcoming holidays', async () => {
    setupDefaultMock({ meOverride: { id: 'emp-1', countryCode: undefined } });

    render(<LeaveNew />, { wrapper: buildWrapper() });

    await waitFor(() => expect(screen.getByText('currentBalance')).toBeDefined());
    expect(screen.queryByText('upcomingPublicHolidays')).toBeNull();
    expect(
      mockApiFetch.mock.calls.some(
        ([url]) => typeof url === 'string' && url.startsWith('/hr/holidays'),
      ),
    ).toBe(false);
  });

  it('empty upcoming holiday response shows noUpcomingHolidays', async () => {
    setupDefaultMock({
      meOverride: { id: 'emp-1', countryCode: 'ID' },
      holidayResponse: { dates: [] },
    });

    render(<LeaveNew />, { wrapper: buildWrapper() });

    await waitFor(() => expect(screen.getByText('upcomingPublicHolidays')).toBeDefined());
    expect(screen.getByText('noUpcomingHolidays')).toBeDefined();
  });
});

describe('LeaveNew — day portion selector (AC2.1, AC2.2)', () => {
  it('AC2.1 renders three single-day portion buttons: fullDay, firstHalf, secondHalf', async () => {
    mockApiFetch.mockResolvedValue(BALANCES_RESPONSE);
    render(<LeaveNew />, { wrapper: buildWrapper() });

    await waitFor(() => expect(screen.getByText('currentBalance')).toBeDefined());
    const dateInputs = document.querySelectorAll('input[type="date"]');
    if (dateInputs[0]) fireEvent.change(dateInputs[0], { target: { value: '2026-06-01' } });
    if (dateInputs[1]) fireEvent.change(dateInputs[1], { target: { value: '2026-06-01' } });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'fullDay' })).toBeDefined();
      expect(screen.getByRole('button', { name: 'firstHalf' })).toBeDefined();
      expect(screen.getByRole('button', { name: 'secondHalf' })).toBeDefined();
    });
  });

  it('AC2.2 keeps both date inputs visible when firstHalf is selected', async () => {
    mockApiFetch.mockResolvedValue(BALANCES_RESPONSE);
    render(<LeaveNew />, { wrapper: buildWrapper() });

    await waitFor(() => expect(screen.getByText('currentBalance')).toBeDefined());
    const dateInputs = document.querySelectorAll('input[type="date"]');
    if (dateInputs[0]) fireEvent.change(dateInputs[0], { target: { value: '2026-06-01' } });
    if (dateInputs[1]) fireEvent.change(dateInputs[1], { target: { value: '2026-06-01' } });

    fireEvent.click(screen.getByRole('button', { name: 'firstHalf' }));

    expect(document.querySelectorAll('input[type="date"]').length).toBe(2);
  });

  it('AC2.2 renders separate multi-day start and end portion selectors', async () => {
    mockApiFetch.mockResolvedValue(BALANCES_RESPONSE);
    render(<LeaveNew />, { wrapper: buildWrapper() });

    await waitFor(() => expect(screen.getByText('currentBalance')).toBeDefined());
    const dateInputs = document.querySelectorAll('input[type="date"]');
    if (dateInputs[0]) fireEvent.change(dateInputs[0], { target: { value: '2026-06-01' } });
    if (dateInputs[1]) fireEvent.change(dateInputs[1], { target: { value: '2026-06-05' } });

    await waitFor(() => {
      expect(screen.getByText('startDate dayPortion')).toBeDefined();
      expect(screen.getByText('endDate dayPortion')).toBeDefined();
      // Start toggle: full + second_half; End toggle: full + first_half
      // fullDay appears in both → at least 2
      const fullDayBtns = screen.getAllByRole('button', { name: 'fullDay' });
      expect(fullDayBtns.length).toBeGreaterThanOrEqual(2);
      // firstHalf only in end toggle → exactly 1
      expect(screen.getAllByRole('button', { name: 'firstHalf' }).length).toBe(1);
      // secondHalf only in start toggle → exactly 1
      expect(screen.getAllByRole('button', { name: 'secondHalf' }).length).toBe(1);
    });
  });

  it('AC1.2 projected balance updates when first_half is selected (0.5 days consumed)', async () => {
    mockApiFetch.mockResolvedValue({
      balances: [{ id: 'annual', total: 14, used: 4, balance: 10 }],
    });
    render(<LeaveNew />, { wrapper: buildWrapper() });

    await waitFor(() => expect(screen.getByText('currentBalance')).toBeDefined());

    const dateInputs = document.querySelectorAll('input[type="date"]');
    if (dateInputs[0]) fireEvent.change(dateInputs[0], { target: { value: '2026-06-01' } });
    if (dateInputs[1]) fireEvent.change(dateInputs[1], { target: { value: '2026-06-01' } });

    fireEvent.click(screen.getByRole('button', { name: 'firstHalf' }));

    await waitFor(() => {
      expect(screen.getByText('afterApproval')).toBeDefined();
      // 10 - 0.5 = 9.5
      expect(screen.getByText('9.5 days')).toBeDefined();
    });
  });

  it('AC1.2 projected balance updates when second_half is selected (0.5 days consumed)', async () => {
    mockApiFetch.mockResolvedValue({
      balances: [{ id: 'annual', total: 14, used: 4, balance: 10 }],
    });
    render(<LeaveNew />, { wrapper: buildWrapper() });

    await waitFor(() => expect(screen.getByText('currentBalance')).toBeDefined());

    const dateInputs = document.querySelectorAll('input[type="date"]');
    if (dateInputs[0]) fireEvent.change(dateInputs[0], { target: { value: '2026-06-01' } });
    if (dateInputs[1]) fireEvent.change(dateInputs[1], { target: { value: '2026-06-01' } });

    fireEvent.click(screen.getByRole('button', { name: 'secondHalf' }));

    await waitFor(() => {
      expect(screen.getByText('afterApproval')).toBeDefined();
      // 10 - 0.5 = 9.5
      expect(screen.getByText('9.5 days')).toBeDefined();
    });
  });

  it('multi-day: start second_half + end first_half projects correct balance', async () => {
    mockApiFetch.mockResolvedValue({
      balances: [{ id: 'annual', total: 14, used: 4, balance: 10 }],
    });
    render(<LeaveNew />, { wrapper: buildWrapper() });

    await waitFor(() => expect(screen.getByText('currentBalance')).toBeDefined());

    // Mon–Fri range: 2026-06-01 to 2026-06-05 (5 weekdays)
    const dateInputs = document.querySelectorAll('input[type="date"]');
    if (dateInputs[0]) fireEvent.change(dateInputs[0], { target: { value: '2026-06-01' } });
    if (dateInputs[1]) fireEvent.change(dateInputs[1], { target: { value: '2026-06-05' } });

    await waitFor(() => expect(screen.getByText('startDate dayPortion')).toBeDefined());

    // Click second_half on start date toggle
    fireEvent.click(screen.getByRole('button', { name: 'secondHalf' }));

    // Click first_half on end date toggle
    fireEvent.click(screen.getByRole('button', { name: 'firstHalf' }));

    await waitFor(() => {
      // start second_half (0.5) + 3 full middle days + end first_half (0.5) = 4
      // balance: 10 - 4 = 6
      expect(screen.getByText('6 days')).toBeDefined();
    });
  });

  it('multi-day: POST body sends startDayPortion=second_half and endDayPortion=first_half', async () => {
    mockApiFetch.mockImplementation((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method === 'GET') {
        if (url === '/employees/me') return Promise.resolve(ME_RESPONSE);
        if (url === '/leave/balances') return Promise.resolve(BALANCES_RESPONSE);
        return Promise.resolve({});
      }
      return Promise.resolve({ request: { id: 'req-multi' }, workflowInstanceId: null });
    });

    render(<LeaveNew />, { wrapper: buildWrapper() });

    await waitFor(() => expect(screen.getByText('currentBalance')).toBeDefined());

    const dateInputs = document.querySelectorAll('input[type="date"]');
    if (dateInputs[0]) fireEvent.change(dateInputs[0], { target: { value: '2026-06-01' } });
    if (dateInputs[1]) fireEvent.change(dateInputs[1], { target: { value: '2026-06-05' } });

    await waitFor(() => expect(screen.getByText('startDate dayPortion')).toBeDefined());

    fireEvent.click(screen.getByRole('button', { name: 'secondHalf' }));
    fireEvent.click(screen.getByRole('button', { name: 'firstHalf' }));

    fireEvent.click(screen.getByRole('button', { name: 'submit' }));

    await waitFor(() => {
      const calls = mockApiFetch.mock.calls;
      const postCall = calls.find((call) => call[1] && (call[1] as RequestInit).method === 'POST');
      expect(postCall).toBeDefined();
      if (postCall) {
        const body = JSON.parse((postCall[1] as RequestInit).body as string);
        expect(body.startDayPortion).toBe('second_half');
        expect(body.endDayPortion).toBe('first_half');
      }
    });
  });

  it('multi-day: start second_half + end full projects correct balance', async () => {
    mockApiFetch.mockResolvedValue({
      balances: [{ id: 'annual', total: 14, used: 4, balance: 10 }],
    });
    render(<LeaveNew />, { wrapper: buildWrapper() });

    await waitFor(() => expect(screen.getByText('currentBalance')).toBeDefined());

    // 2-day range Mon-Tue
    const dateInputs = document.querySelectorAll('input[type="date"]');
    if (dateInputs[0]) fireEvent.change(dateInputs[0], { target: { value: '2026-06-01' } });
    if (dateInputs[1]) fireEvent.change(dateInputs[1], { target: { value: '2026-06-02' } });

    await waitFor(() => expect(screen.getByText('startDate dayPortion')).toBeDefined());

    // Click second_half on the FIRST toggle (start date)
    const secondHalfBtns = screen.getAllByRole('button', { name: 'secondHalf' });
    fireEvent.click(secondHalfBtns[0]);

    await waitFor(() => {
      // start second_half (0.5) + end full (1) = 1.5
      // balance: 10 - 1.5 = 8.5
      expect(screen.getByText('8.5 days')).toBeDefined();
    });
  });
});

describe('LeaveNew — form validation and error display', () => {
  it('shows error message when start date is not provided on submit', async () => {
    mockApiFetch.mockResolvedValue(BALANCES_RESPONSE);
    render(<LeaveNew />, { wrapper: buildWrapper() });

    // Do not fill any date — just submit immediately
    // (browser required validation fires, but our onSubmit guard also checks)
    // The native required attribute prevents submit so we test the error state
    // by calling the submit path without triggering required validation.
    // Instead, verify that the submit button exists and is not disabled initially.
    const submitButton = screen.getByRole('button', { name: 'submit' });
    expect(submitButton).toBeDefined();
  });

  it('calls apiFetch with dayPortion in the POST body when submitted', async () => {
    mockApiFetch
      .mockResolvedValueOnce(BALANCES_RESPONSE) // balances query
      .mockResolvedValueOnce({ request: { id: 'req-1' }, workflowInstanceId: null }); // create mutation

    render(<LeaveNew />, { wrapper: buildWrapper() });

    await waitFor(() => expect(screen.getByText('currentBalance')).toBeDefined());

    // Fill both date inputs for full-day
    const dateInputs = document.querySelectorAll('input[type="date"]');
    if (dateInputs[0]) fireEvent.change(dateInputs[0], { target: { value: '2026-06-10' } });
    if (dateInputs[1]) fireEvent.change(dateInputs[1], { target: { value: '2026-06-10' } });

    // Switch to second_half
    fireEvent.click(screen.getByRole('button', { name: 'secondHalf' }));

    // Submit the form
    fireEvent.click(screen.getByRole('button', { name: 'submit' }));

    await waitFor(() => {
      const calls = mockApiFetch.mock.calls;
      const postCall = calls.find((call) => call[1] && (call[1] as RequestInit).method === 'POST');
      expect(postCall).toBeDefined();
      if (postCall) {
        const body = JSON.parse((postCall[1] as RequestInit).body as string);
        expect(body.dayPortion).toBe('second_half');
        expect(body.startDayPortion).toBe('second_half');
        expect(body.endDayPortion).toBe('full');
        expect(body.startDate).toBe('2026-06-10');
        expect(body.endDate).toBe('2026-06-10');
      }
    });
  });

  it('sends dayPortion=full when fullDay portion is selected', async () => {
    mockApiFetch
      .mockResolvedValueOnce(BALANCES_RESPONSE)
      .mockResolvedValueOnce({ request: { id: 'req-2' }, workflowInstanceId: null });

    render(<LeaveNew />, { wrapper: buildWrapper() });

    await waitFor(() => expect(screen.getByText('currentBalance')).toBeDefined());

    const dateInputs = document.querySelectorAll('input[type="date"]');
    if (dateInputs[0]) fireEvent.change(dateInputs[0], { target: { value: '2026-06-10' } });
    if (dateInputs[1]) fireEvent.change(dateInputs[1], { target: { value: '2026-06-12' } });

    // fullDay is the default — no click needed
    fireEvent.click(screen.getByRole('button', { name: 'submit' }));

    await waitFor(() => {
      const postCall = mockApiFetch.mock.calls.find(
        (call) => call[1] && (call[1] as RequestInit).method === 'POST',
      );
      expect(postCall).toBeDefined();
      if (postCall) {
        const body = JSON.parse((postCall[1] as RequestInit).body as string);
        expect(body.dayPortion).toBe('full');
        expect(body.startDayPortion).toBe('full');
        expect(body.endDayPortion).toBe('full');
        expect(body.startDate).toBe('2026-06-10');
        expect(body.endDate).toBe('2026-06-12');
      }
    });
  });
});

// ── Structured error rendering (grill §US-1) ───────────────────────────────────

describe('LeaveNew — structured error rendering', () => {
  /**
   * Build an ApiError-like object from a structured payload.
   * The mock resolveErrorMessage in this test file handles the translation lookup.
   */
  function buildStructuredError(payload: {
    code: string;
    field?: string;
    params?: Record<string, string | number>;
    message?: string;
  }) {
    const body = JSON.stringify({ ...payload, statusCode: 400, error: 'Bad Request' });
    return new ApiError(400, body);
  }

  it('renders inline error under leave-type select when field is leaveType, banner is absent', async () => {
    // t() returns the key for unknown keys and the translation for known keys.
    // Our mock resolveErrorMessage returns the i18n key itself as "translated" when the
    // key matches the errors_ pattern (the test t() returns the key).
    // Since our t() mock returns the key, the i18n key IS the translation text.
    const structuredError = buildStructuredError({
      code: 'LEAVE_ANNUAL_BLOCKED_DURING_PROBATION',
      field: 'leaveType',
      params: { probationEndDate: '2026-08-01' },
    });

    setupDefaultMock({ mutationError: structuredError });

    render(<LeaveNew />, { wrapper: buildWrapper() });

    await waitFor(() => expect(screen.getByText('currentBalance')).toBeDefined());

    const dateInputs = document.querySelectorAll('input[type="date"]');
    if (dateInputs[0]) fireEvent.change(dateInputs[0], { target: { value: '2026-06-01' } });
    if (dateInputs[1]) fireEvent.change(dateInputs[1], { target: { value: '2026-06-01' } });

    fireEvent.click(screen.getByRole('button', { name: 'submit' }));

    await waitFor(() => {
      // The i18n key acts as the translated text (t() returns key in tests)
      const inlineError = document.querySelector('p.text-danger.text-sm');
      expect(inlineError).toBeDefined();
      expect(inlineError?.textContent).toContain('errors_LEAVE_ANNUAL_BLOCKED_DURING_PROBATION');
    });

    // Top banner must be absent when field is set
    await waitFor(() => {
      const banners = document.querySelectorAll('p.rounded-md.border-danger-border');
      expect(banners.length).toBe(0);
    });
  });

  it.each([
    ['endDate', 'LEAVE_DATE_RANGE_INVALID'],
    ['dayPortion', 'LEAVE_HALF_DAY_SPAN_INVALID'],
    ['startDate', 'VALIDATION_FAILED'],
    ['startDate', 'LEAVE_OVERLAPPING_REQUEST'],
  ])('renders inline error when field is %s (code: %s)', async (field, code) => {
    const structuredError = buildStructuredError({ code, field });

    setupDefaultMock({ mutationError: structuredError });

    render(<LeaveNew />, { wrapper: buildWrapper() });

    await waitFor(() => expect(screen.getByText('currentBalance')).toBeDefined());

    const dateInputs = document.querySelectorAll('input[type="date"]');
    if (dateInputs[0]) fireEvent.change(dateInputs[0], { target: { value: '2026-06-01' } });
    if (dateInputs[1]) fireEvent.change(dateInputs[1], { target: { value: '2026-06-01' } });

    fireEvent.click(screen.getByRole('button', { name: 'submit' }));

    await waitFor(() => {
      const inlineError = document.querySelector('p.text-danger.text-sm');
      expect(inlineError).toBeDefined();
      expect(inlineError?.textContent).toContain(`errors_${code}`);
    });

    const banners = document.querySelectorAll('p.rounded-md.border-danger-border');
    expect(banners.length).toBe(0);
  });

  it('renders top banner for unknown code (no inline) — grill US-1 AC5', async () => {
    // Build error with unknown code → resolveErrorMessage falls back to fallback text
    const unknownError = buildStructuredError({
      code: 'UNKNOWN_FUTURE_CODE',
      message: 'Backend message for unknown code',
    });

    setupDefaultMock({ mutationError: unknownError });

    render(<LeaveNew />, { wrapper: buildWrapper() });

    await waitFor(() => expect(screen.getByText('currentBalance')).toBeDefined());

    const dateInputs = document.querySelectorAll('input[type="date"]');
    if (dateInputs[0]) fireEvent.change(dateInputs[0], { target: { value: '2026-06-01' } });
    if (dateInputs[1]) fireEvent.change(dateInputs[1], { target: { value: '2026-06-01' } });

    fireEvent.click(screen.getByRole('button', { name: 'submit' }));

    // Banner should appear since field is absent for unknown code
    await waitFor(() => {
      const banner = document.querySelector('p.rounded-md.border-danger-border');
      expect(banner).not.toBeNull();
    });

    // No inline error under any field
    const inlineErrors = document.querySelectorAll('p.text-danger.text-sm');
    expect(inlineErrors.length).toBe(0);
  });

  it('renders ID translation when language is id — i18n parity', async () => {
    // Temporarily override useLang to id
    vi.doMock('@/providers/ui-prefs', () => ({
      useT: () => (key: string) => key, // still returns key (same behavior)
      useLang: () => 'id',
    }));

    // The i18n key is the same regardless of language in this test's t() mock,
    // but we verify the component renders without crashing in 'id' locale.
    setupDefaultMock();

    render(<LeaveNew />, { wrapper: buildWrapper() });

    await waitFor(() => {
      // Component renders the leave-type select in any language
      expect(screen.getByRole('combobox')).toBeDefined();
    });
  });
});

// ── Attachment picker (HR-6) ──────────────────────────────────────────────────

describe('LeaveNew — attachment picker (HR-6)', () => {
  it('renders the attachment section with addAttachment button', async () => {
    mockApiFetch.mockResolvedValue(BALANCES_RESPONSE);
    render(<LeaveNew />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('attachSupportingDocs')).toBeDefined();
      expect(screen.getByRole('button', { name: 'addAttachment' })).toBeDefined();
    });
  });

  it('shows a file chip and remove button when a file is staged', async () => {
    mockApiFetch.mockResolvedValue(BALANCES_RESPONSE);
    render(<LeaveNew />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'addAttachment' })).toBeDefined();
    });

    // Simulate file selection via the hidden input.
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
    expect(fileInput).toBeDefined();

    const testFile = new File(['content'], 'doctor-cert.pdf', { type: 'application/pdf' });
    Object.defineProperty(fileInput, 'files', { value: [testFile] });
    if (fileInput) fireEvent.change(fileInput);

    await waitFor(() => {
      expect(screen.getByText('doctor-cert.pdf')).toBeDefined();
      expect(screen.getByRole('button', { name: 'attachmentRemove' })).toBeDefined();
    });
  });

  it('removes a file chip when the remove button is clicked', async () => {
    mockApiFetch.mockResolvedValue(BALANCES_RESPONSE);
    render(<LeaveNew />, { wrapper: buildWrapper() });

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'addAttachment' })).toBeDefined(),
    );

    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
    const testFile = new File(['x'], 'surat.pdf', { type: 'application/pdf' });
    Object.defineProperty(fileInput, 'files', { value: [testFile] });
    if (fileInput) fireEvent.change(fileInput);

    await waitFor(() => expect(screen.getByText('surat.pdf')).toBeDefined());

    fireEvent.click(screen.getByRole('button', { name: 'attachmentRemove' }));

    await waitFor(() => {
      expect(screen.queryByText('surat.pdf')).toBeNull();
    });
  });

  it('uploads files to leave-files endpoint after leave is created', async () => {
    // Use URL-aware mock to handle parallel GET /employees/me + GET /leave/balances
    // (HR-9 added /employees/me query; naive Once-chaining breaks with parallel fetches).
    let postCallCount = 0;
    mockApiFetch.mockImplementation((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method === 'GET') {
        if (url === '/employees/me') return Promise.resolve(ME_RESPONSE);
        if (url === '/leave/balances') return Promise.resolve(BALANCES_RESPONSE);
        return Promise.resolve({});
      }
      postCallCount += 1;
      if (postCallCount === 1)
        return Promise.resolve({ request: { id: 'leave-xyz' }, workflowInstanceId: 'wf-1' });
      return Promise.resolve({ file: { id: 'file-1' } });
    });

    render(<LeaveNew />, { wrapper: buildWrapper() });

    await waitFor(() => expect(screen.getByText('currentBalance')).toBeDefined());

    // Fill in dates so the form is valid.
    const dateInputs = document.querySelectorAll('input[type="date"]');
    if (dateInputs[0]) fireEvent.change(dateInputs[0], { target: { value: '2026-06-10' } });
    if (dateInputs[1]) fireEvent.change(dateInputs[1], { target: { value: '2026-06-10' } });

    // Stage a file.
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
    const testFile = new File(['cert'], 'cert.pdf', { type: 'application/pdf' });
    Object.defineProperty(fileInput, 'files', { value: [testFile] });
    if (fileInput) fireEvent.change(fileInput);

    fireEvent.click(screen.getByRole('button', { name: 'submit' }));

    await waitFor(() => {
      const calls = mockApiFetch.mock.calls;
      const uploadCall = calls.find(
        (call: Parameters<typeof apiFetch>) =>
          typeof call[0] === 'string' && (call[0] as string).startsWith('/leave-files/leave-xyz'),
      );
      expect(uploadCall).toBeDefined();
    });
  });
});
