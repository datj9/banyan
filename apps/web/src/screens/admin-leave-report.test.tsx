import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// ─── Mocks ────────────────────────────────────────────────────────────────────

vi.mock('@/providers/ui-prefs', () => ({
  useT: () => (key: string) => key,
  useLang: () => 'en',
}));

vi.mock('@/lib/errors', () => ({
  getUserMessage: (_e: unknown, _t: unknown, fallback?: string) => fallback ?? 'error',
}));

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
}));

const mockApiFetch = vi.fn();
vi.mock('@/lib/api', () => ({
  apiFetch: (...args: unknown[]) => mockApiFetch(...args),
  getAccessToken: () => 'test-token',
}));

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const FIXTURE_ROW = {
  id: 'lr-1',
  employeeCode: 'EMP001',
  fullName: 'Alice Tan',
  country: 'ID',
  costCenter: 'Engineering',
  leaveType: 'annual',
  startDate: '2026-03-10',
  endDate: '2026-03-12',
  dayPortionSummary: 'full',
  days: 3,
  status: 'approved',
  submittedAt: '2026-03-01T08:00:00.000Z',
};

const FIXTURE_RESULT = {
  rows: [FIXTURE_ROW],
  hasMore: false,
  summary: {
    total: 1,
    totalDaysApproved: 3,
    byType: { annual: 3 },
  },
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

function createClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

function Wrapper({ children }: { children: React.ReactNode }) {
  return <QueryClientProvider client={createClient()}>{children}</QueryClientProvider>;
}

import { AdminLeaveReport } from '@/screens/admin/reports/admin-leave-report';

// ─── Tests ────────────────────────────────────────────────────────────────────

const mockFetch = vi.fn();

describe('AdminLeaveReport', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', mockFetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows loading state initially', () => {
    mockApiFetch.mockImplementation((url: string) => {
      if (url.startsWith('/admin/payroll/countries')) {
        return Promise.resolve({ countries: [{ code: 'ID', name: 'Indonesia' }] });
      }
      if (url.startsWith('/admin/leave-policy')) {
        return Promise.resolve({ global: { specialQuotas: {} }, countries: [] });
      }
      return new Promise(() => {});
    });
    render(
      <Wrapper>
        <AdminLeaveReport />
      </Wrapper>,
    );
    expect(screen.getByTestId('leave-report-loading')).toBeInTheDocument();
  });

  it('renders filter panel', () => {
    mockApiFetch.mockReturnValue(new Promise(() => {}));
    render(
      <Wrapper>
        <AdminLeaveReport />
      </Wrapper>,
    );
    expect(screen.getByTestId('leave-report-filters')).toBeInTheDocument();
  });

  it('renders table with row data on success', async () => {
    mockApiFetch.mockResolvedValue(FIXTURE_RESULT);
    render(
      <Wrapper>
        <AdminLeaveReport />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('leave-report-table')).toBeInTheDocument();
    });

    expect(screen.getByText('Alice Tan')).toBeInTheDocument();
    expect(screen.getByText('EMP001')).toBeInTheDocument();
    expect(screen.getAllByText('annual').length).toBeGreaterThan(0);
    expect(screen.getByText('Engineering')).toBeInTheDocument();
  });

  it('shows summary stats on success', async () => {
    mockApiFetch.mockResolvedValue(FIXTURE_RESULT);
    render(
      <Wrapper>
        <AdminLeaveReport />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('leave-report-summary')).toBeInTheDocument();
    });
    // summaryTotalRequests stat
    expect(screen.getByText('1')).toBeInTheDocument();
  });

  it('shows empty state when rows is empty', async () => {
    mockApiFetch.mockResolvedValue({
      rows: [],
      hasMore: false,
      summary: { total: 0, totalDaysApproved: 0, byType: {} },
    });
    render(
      <Wrapper>
        <AdminLeaveReport />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('leave-report-empty')).toBeInTheDocument();
    });
  });

  it('shows error banner when apiFetch rejects', async () => {
    mockApiFetch.mockRejectedValue(new Error('network error'));
    render(
      <Wrapper>
        <AdminLeaveReport />
      </Wrapper>,
    );

    await waitFor(() => {
      // Error text is rendered by getUserMessage mock → 'error'
      expect(screen.getByText('error')).toBeInTheDocument();
    });
  });

  it('renders CSV export button', async () => {
    mockApiFetch.mockResolvedValue(FIXTURE_RESULT);
    render(
      <Wrapper>
        <AdminLeaveReport />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('leave-report-csv-btn')).toBeInTheDocument();
    });
  });

  it('calls correct API endpoint on mount', async () => {
    mockApiFetch.mockResolvedValue(FIXTURE_RESULT);
    render(
      <Wrapper>
        <AdminLeaveReport />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith(expect.stringContaining('/admin/reports/leave'));
    });
  });

  it('country and leave type controls are HTMLSelectElement', () => {
    mockApiFetch.mockImplementation((url: string) => {
      if (url.startsWith('/admin/payroll/countries')) {
        return Promise.resolve({
          countries: [
            { code: 'ID', name: 'Indonesia' },
            { code: 'VN', name: 'Vietnam' },
          ],
        });
      }
      if (url.startsWith('/admin/leave-policy')) {
        return Promise.resolve({
          global: { specialQuotas: { sick: 10 } },
          countries: [{ code: 'VN', specialQuotas: { personal: 2 } }],
        });
      }
      return new Promise(() => {});
    });
    render(
      <Wrapper>
        <AdminLeaveReport />
      </Wrapper>,
    );

    const countrySelect = screen.getByTestId('filter-country');
    expect(countrySelect).toBeInstanceOf(HTMLSelectElement);

    const leaveTypeSelect = screen.getByTestId('filter-leave-type');
    expect(leaveTypeSelect).toBeInstanceOf(HTMLSelectElement);
  });

  it('changing country to VN and leave type to sick, clicking filter, calls report endpoint with correct params', async () => {
    mockApiFetch.mockImplementation((url: string) => {
      if (url.startsWith('/admin/payroll/countries')) {
        return Promise.resolve({
          countries: [
            { code: 'ID', name: 'Indonesia' },
            { code: 'VN', name: 'Vietnam' },
          ],
        });
      }
      if (url.startsWith('/admin/leave-policy')) {
        return Promise.resolve({
          global: { specialQuotas: { sick: 10 } },
          countries: [{ code: 'VN', specialQuotas: { personal: 2 } }],
        });
      }
      if (url.startsWith('/admin/reports/leave')) {
        return Promise.resolve(FIXTURE_RESULT);
      }
      return new Promise(() => {});
    });
    render(
      <Wrapper>
        <AdminLeaveReport />
      </Wrapper>,
    );

    // Wait for the selects to be populated
    await waitFor(() => {
      const countrySelect = screen.getByTestId('filter-country') as HTMLSelectElement;
      expect(countrySelect.options.length).toBeGreaterThan(1);
    });

    const countrySelect = screen.getByTestId('filter-country') as HTMLSelectElement;
    const leaveTypeSelect = screen.getByTestId('filter-leave-type') as HTMLSelectElement;
    const filterButton = screen.getByText('filter');

    fireEvent.change(countrySelect, { target: { value: 'VN' } });
    fireEvent.change(leaveTypeSelect, { target: { value: 'sick' } });
    fireEvent.click(filterButton);

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith(expect.stringContaining('country=VN'));
      expect(mockApiFetch).toHaveBeenCalledWith(expect.stringContaining('leaveType=sick'));
    });
  });

  it('shows CSV error banner when download fetch rejects', async () => {
    mockApiFetch.mockResolvedValue(FIXTURE_RESULT);
    mockFetch.mockRejectedValue(new Error('network error'));

    render(
      <Wrapper>
        <AdminLeaveReport />
      </Wrapper>,
    );

    // Wait for table to appear so CSV button is visible
    await waitFor(() => {
      expect(screen.getByTestId('leave-report-csv-btn')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('leave-report-csv-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('leave-report-csv-error')).toBeInTheDocument();
    });
  });
});
