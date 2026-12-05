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
  employeeCode: 'EMP001',
  fullName: 'Alice Tan',
  country: 'ID',
  costCenter: 'Engineering',
  leaveType: 'annual',
  year: 2026,
  accrued: 14,
  carriedIn: 2,
  used: 5,
  available: 11,
};

const FIXTURE_RESULT = {
  rows: [FIXTURE_ROW],
  hasMore: false,
};

const FIXTURE_COUNTRIES = {
  countries: [
    { code: 'ID', name: 'Indonesia' },
    { code: 'VN', name: 'Vietnam' },
  ],
};

const FIXTURE_LEAVE_POLICY = {
  global: { specialQuotas: { sick: 10 } },
  countries: [{ specialQuotas: { personal: 2 } }],
};

const FIXTURE_EMPLOYEES = {
  employees: [
    { id: 'emp-uuid-1', fullName: 'Alice Tan' },
    { id: 'emp-uuid-2', fullName: 'Bob Smith' },
  ],
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

function createClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

function Wrapper({ children }: { children: React.ReactNode }) {
  return <QueryClientProvider client={createClient()}>{children}</QueryClientProvider>;
}

import { AdminLeaveBalanceReport } from '@/screens/admin/reports/admin-leave-balance-report';

// ─── Tests ────────────────────────────────────────────────────────────────────

const mockFetch = vi.fn();

describe('AdminLeaveBalanceReport', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', mockFetch);
    // Default mock that returns different data based on URL
    mockApiFetch.mockImplementation((url: string) => {
      if (
        url === '/admin/reports/leave-balance' ||
        url.startsWith('/admin/reports/leave-balance?')
      ) {
        return Promise.resolve(FIXTURE_RESULT);
      }
      if (url === '/admin/payroll/countries') {
        return Promise.resolve(FIXTURE_COUNTRIES);
      }
      if (url === '/admin/leave-policy') {
        return Promise.resolve(FIXTURE_LEAVE_POLICY);
      }
      if (url === '/admin/employees') {
        return Promise.resolve(FIXTURE_EMPLOYEES);
      }
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows loading state initially', () => {
    mockApiFetch.mockReturnValue(new Promise(() => {}));
    render(
      <Wrapper>
        <AdminLeaveBalanceReport />
      </Wrapper>,
    );
    expect(screen.getByTestId('leave-balance-loading')).toBeInTheDocument();
  });

  it('renders filter panel', () => {
    mockApiFetch.mockReturnValue(new Promise(() => {}));
    render(
      <Wrapper>
        <AdminLeaveBalanceReport />
      </Wrapper>,
    );
    expect(screen.getByTestId('leave-balance-filters')).toBeInTheDocument();
  });

  it('renders table with row data on success', async () => {
    mockApiFetch.mockResolvedValue(FIXTURE_RESULT);
    render(
      <Wrapper>
        <AdminLeaveBalanceReport />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('leave-balance-table')).toBeInTheDocument();
    });

    expect(screen.getByText('Alice Tan')).toBeInTheDocument();
    expect(screen.getByText('EMP001')).toBeInTheDocument();
    expect(screen.getAllByText('annual')[0]).toBeInTheDocument(); // first is in table
    // available = 11
    expect(screen.getByText('11')).toBeInTheDocument();
  });

  it('shows empty state when rows is empty', async () => {
    mockApiFetch.mockResolvedValue({ rows: [], hasMore: false });
    render(
      <Wrapper>
        <AdminLeaveBalanceReport />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('leave-balance-empty')).toBeInTheDocument();
    });
  });

  it('shows error banner when apiFetch rejects', async () => {
    mockApiFetch.mockRejectedValue(new Error('network error'));
    render(
      <Wrapper>
        <AdminLeaveBalanceReport />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByText('error')).toBeInTheDocument();
    });
  });

  it('renders CSV export button when data is available', async () => {
    mockApiFetch.mockResolvedValue(FIXTURE_RESULT);
    render(
      <Wrapper>
        <AdminLeaveBalanceReport />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('leave-balance-csv-btn')).toBeInTheDocument();
    });
  });

  it('calls correct API endpoint on mount', async () => {
    mockApiFetch.mockResolvedValue(FIXTURE_RESULT);
    render(
      <Wrapper>
        <AdminLeaveBalanceReport />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith(
        expect.stringContaining('/admin/reports/leave-balance'),
      );
    });
  });

  it('shows hasMore banner when result has more rows', async () => {
    mockApiFetch.mockResolvedValue({ ...FIXTURE_RESULT, hasMore: true });
    render(
      <Wrapper>
        <AdminLeaveBalanceReport />
      </Wrapper>,
    );

    await waitFor(() => {
      // hasMoreRows key rendered as the key itself by the mock t() function
      expect(screen.getByText('hasMoreRows')).toBeInTheDocument();
    });
  });

  it('highlights negative available in red', async () => {
    const negativeRow = { ...FIXTURE_ROW, available: -2 };
    mockApiFetch.mockResolvedValue({ rows: [negativeRow], hasMore: false });
    render(
      <Wrapper>
        <AdminLeaveBalanceReport />
      </Wrapper>,
    );

    await waitFor(() => {
      const cell = screen.getByText('-2');
      expect(cell.className).toContain('text-danger');
    });
  });

  it('shows CSV error banner when download fetch rejects', async () => {
    mockApiFetch.mockResolvedValue(FIXTURE_RESULT);
    mockFetch.mockRejectedValue(new Error('network error'));

    render(
      <Wrapper>
        <AdminLeaveBalanceReport />
      </Wrapper>,
    );

    // Wait for CSV button to appear (data loaded)
    await waitFor(() => {
      expect(screen.getByTestId('leave-balance-csv-btn')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('leave-balance-csv-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('leave-balance-csv-error')).toBeInTheDocument();
    });
  });

  it('country and leave type controls are select elements', async () => {
    render(
      <Wrapper>
        <AdminLeaveBalanceReport />
      </Wrapper>,
    );

    const countrySelect = screen.getByTestId('filter-country');
    const leaveTypeSelect = screen.getByTestId('filter-leave-type');

    expect(countrySelect.tagName).toBe('SELECT');
    expect(leaveTypeSelect.tagName).toBe('SELECT');
  });

  it('filters by country and leave type correctly', async () => {
    // Track mock calls
    const mockCalls: string[] = [];
    mockApiFetch.mockImplementation((url: string) => {
      mockCalls.push(url);
      if (
        url === '/admin/reports/leave-balance' ||
        url.startsWith('/admin/reports/leave-balance?')
      ) {
        return Promise.resolve(FIXTURE_RESULT);
      }
      if (url === '/admin/payroll/countries') {
        return Promise.resolve(FIXTURE_COUNTRIES);
      }
      if (url === '/admin/leave-policy') {
        return Promise.resolve(FIXTURE_LEAVE_POLICY);
      }
      if (url === '/admin/employees') {
        return Promise.resolve(FIXTURE_EMPLOYEES);
      }
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });

    render(
      <Wrapper>
        <AdminLeaveBalanceReport />
      </Wrapper>,
    );

    // Wait for initial load
    await waitFor(() => {
      expect(screen.getByTestId('leave-balance-table')).toBeInTheDocument();
    });

    // Clear mock calls to focus on filter call
    mockCalls.length = 0;

    // Select country = VN and leaveType = sick
    const countrySelect = screen.getByTestId('filter-country');
    const leaveTypeSelect = screen.getByTestId('filter-leave-type');

    fireEvent.change(countrySelect, { target: { value: 'VN' } });
    fireEvent.change(leaveTypeSelect, { target: { value: 'sick' } });

    // Click filter button
    const filterButton = screen.getByText('filter');
    fireEvent.click(filterButton);

    // Wait for the API to be called with correct params
    await waitFor(() => {
      const balanceCall = mockCalls.find((url) => url.includes('/admin/reports/leave-balance'));
      expect(balanceCall).toBeDefined();
      expect(balanceCall).toContain('country=VN');
      expect(balanceCall).toContain('leaveType=sick');
    });
  });

  it('employee filter is a select with options from /admin/employees', async () => {
    render(
      <Wrapper>
        <AdminLeaveBalanceReport />
      </Wrapper>,
    );

    // Wait for data to load
    await waitFor(() => {
      expect(screen.getByTestId('leave-balance-table')).toBeInTheDocument();
    });

    const employeeSelect = screen.getByTestId('filter-employee');
    expect(employeeSelect.tagName).toBe('SELECT');
    expect(screen.getByRole('option', { name: 'Alice Tan' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Bob Smith' })).toBeInTheDocument();
  });

  it('selecting employee and applying filter sends employeeId to API', async () => {
    const mockCalls: string[] = [];
    mockApiFetch.mockImplementation((url: string) => {
      mockCalls.push(url as string);
      if (
        url === '/admin/reports/leave-balance' ||
        url.startsWith('/admin/reports/leave-balance?')
      ) {
        return Promise.resolve(FIXTURE_RESULT);
      }
      if (url === '/admin/payroll/countries') {
        return Promise.resolve(FIXTURE_COUNTRIES);
      }
      if (url === '/admin/leave-policy') {
        return Promise.resolve(FIXTURE_LEAVE_POLICY);
      }
      if (url === '/admin/employees') {
        return Promise.resolve(FIXTURE_EMPLOYEES);
      }
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });

    render(
      <Wrapper>
        <AdminLeaveBalanceReport />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('leave-balance-table')).toBeInTheDocument();
    });

    mockCalls.length = 0;

    const employeeSelect = screen.getByTestId('filter-employee');
    fireEvent.change(employeeSelect, { target: { value: 'emp-uuid-1' } });

    const filterButton = screen.getByText('filter');
    fireEvent.click(filterButton);

    await waitFor(() => {
      const balanceCall = mockCalls.find((url) => url.includes('/admin/reports/leave-balance'));
      expect(balanceCall).toContain('employeeId=emp-uuid-1');
    });
  });
});
