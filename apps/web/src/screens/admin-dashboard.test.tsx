/**
 * AdminDashboard tests (HR-13).
 *
 * The dashboard now makes 4 parallel React Query fetches:
 *   - /admin/employees/dashboard      — cards 1–4 (employee data)
 *   - /admin/leave/dashboard          — card 5 (leave bar chart)
 *   - /admin/reimbursement/dashboard  — card 6 (reimbursement line chart)
 *   - /admin/travel/dashboard         — card 7 (travel bar chart)
 *
 * TODO(tester): add card-6 reimbursement chart tests with mock currency toggle
 * TODO(tester): add card-7 travel chart tests with mock bucket data
 * TODO(tester): test DashboardFilters changes propagate new query keys
 * TODO(tester): test per-card error isolation (one failing query doesn't blank others)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import React from 'react';

vi.mock('@/providers/ui-prefs', () => ({
  useT: () => (key: string) => key,
  useLang: () => 'en',
}));

vi.mock('@/lib/errors', () => ({
  getUserMessage: (_e: unknown, _t: unknown, fallback?: string) => fallback ?? 'unexpectedError',
}));

vi.mock('@/lib/api', () => ({
  apiFetch: vi.fn(),
  getAccessToken: vi.fn(() => null),
}));

import { apiFetch } from '@/lib/api';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AdminDashboard } from '@/screens/admin/reports/admin-dashboard';

const mockApiFetch = vi.mocked(apiFetch);

function buildWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

const EMP_DASHBOARD_RESPONSE = {
  dashboard: {
    headcount: {
      total: 42,
      byCountry: [
        { countryCode: 'ID', count: 30 },
        { countryCode: 'VN', count: 12 },
      ],
      byStatus: [
        { status: 'permanent', count: 35 },
        { status: 'probation', count: 7 },
      ],
    },
    probationWatchlist: [
      {
        id: 'emp-1',
        fullName: 'Alice Smith',
        countryCode: 'ID',
        jobGrade: 'G3',
        probationEndDate: '2026-06-01',
      },
    ],
    contractEndingSoon: [
      {
        id: 'emp-2',
        fullName: 'Dani Kurniawan',
        countryCode: 'ID',
        jobGrade: 'G4',
        employmentStatus: 'contract_2',
        separationDate: '2026-07-10',
      },
    ],
    leaveUsage: {
      year: 2026,
      byCountry: [
        { countryCode: 'ID', avgUsedDays: 5.5 },
        { countryCode: 'VN', avgUsedDays: 3.2 },
      ],
      top5: [
        { fullName: 'Bob Jones', jobGrade: 'G2', usedDays: 12 },
        { fullName: 'Carol Tan', jobGrade: 'G4', usedDays: 10 },
      ],
    },
    upcomingBirthdays: null,
  },
};

const LEAVE_DASHBOARD_RESPONSE = {
  buckets: [],
  pendingCount: 3,
  avgApprovalHours: null,
};

const REIMBURSEMENT_DASHBOARD_RESPONSE = {
  buckets: [],
  partialConversion: false,
  targetCurrency: 'IDR',
};

const TRAVEL_DASHBOARD_RESPONSE = {
  buckets: [],
  upcomingTrips: 5,
};

const LEAVE_CALENDAR_RESPONSE = { byDate: {} };

function mockAllEndpoints() {
  mockApiFetch.mockImplementation((url: string) => {
    if (String(url).includes('/admin/employees/dashboard')) {
      return Promise.resolve(EMP_DASHBOARD_RESPONSE);
    }
    if (String(url).includes('/admin/leave/calendar')) {
      return Promise.resolve(LEAVE_CALENDAR_RESPONSE);
    }
    if (String(url).includes('/admin/leave/dashboard')) {
      return Promise.resolve(LEAVE_DASHBOARD_RESPONSE);
    }
    if (String(url).includes('/admin/reimbursement/dashboard')) {
      return Promise.resolve(REIMBURSEMENT_DASHBOARD_RESPONSE);
    }
    if (String(url).includes('/admin/travel/dashboard')) {
      return Promise.resolve(TRAVEL_DASHBOARD_RESPONSE);
    }
    return Promise.resolve({});
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('AdminDashboard', () => {
  it('shows loading skeletons while data is being fetched', () => {
    mockApiFetch.mockReturnValue(new Promise(() => undefined));
    render(<AdminDashboard />, { wrapper: buildWrapper() });
    const pulsingDivs = document.querySelectorAll('.animate-pulse');
    expect(pulsingDivs.length).toBeGreaterThan(0);
  });

  it('renders the headcount widget with total and breakdown rows', async () => {
    mockAllEndpoints();
    render(<AdminDashboard />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('dashHeadcount')).toBeDefined();
    });
    // Total
    expect(screen.getByText('42')).toBeDefined();
    // byCountry rows
    const idCells = screen.getAllByText('ID');
    expect(idCells.length).toBeGreaterThan(0);
    // byStatus rows
    expect(screen.getByText('permanent')).toBeDefined();
    expect(screen.getByText('probation')).toBeDefined();
  });

  it('renders the probation watchlist with employee rows', async () => {
    mockAllEndpoints();
    render(<AdminDashboard />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('dashProbationWatchlist')).toBeDefined();
    });
    expect(screen.getByText('Alice Smith')).toBeDefined();
  });

  it('shows empty message when probation watchlist is empty', async () => {
    const emptyResponse = {
      dashboard: {
        ...EMP_DASHBOARD_RESPONSE.dashboard,
        probationWatchlist: [],
      },
    };
    mockApiFetch.mockImplementation((url: string) => {
      if (String(url).includes('/admin/employees/dashboard')) return Promise.resolve(emptyResponse);
      if (String(url).includes('/admin/leave/calendar'))
        return Promise.resolve(LEAVE_CALENDAR_RESPONSE);
      if (String(url).includes('/admin/leave/dashboard'))
        return Promise.resolve(LEAVE_DASHBOARD_RESPONSE);
      if (String(url).includes('/admin/reimbursement/dashboard'))
        return Promise.resolve(REIMBURSEMENT_DASHBOARD_RESPONSE);
      if (String(url).includes('/admin/travel/dashboard'))
        return Promise.resolve(TRAVEL_DASHBOARD_RESPONSE);
      return Promise.resolve({});
    });
    render(<AdminDashboard />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('dashProbationEmpty')).toBeDefined();
    });
  });

  // MEDIUM-5: probation watchlist empty-state hides table and shows message only.
  // Contract Ending Soon also uses dashColName/dashColEndDate headers, so empty
  // both watchlists to keep the assertion scoped to "no table renders".
  it('does not render the probation table when watchlist is empty', async () => {
    const emptyResponse = {
      dashboard: {
        ...EMP_DASHBOARD_RESPONSE.dashboard,
        probationWatchlist: [],
        contractEndingSoon: [],
      },
    };
    mockApiFetch.mockImplementation((url: string) => {
      if (String(url).includes('/admin/employees/dashboard')) return Promise.resolve(emptyResponse);
      if (String(url).includes('/admin/leave/calendar'))
        return Promise.resolve(LEAVE_CALENDAR_RESPONSE);
      if (String(url).includes('/admin/leave/dashboard'))
        return Promise.resolve(LEAVE_DASHBOARD_RESPONSE);
      if (String(url).includes('/admin/reimbursement/dashboard'))
        return Promise.resolve(REIMBURSEMENT_DASHBOARD_RESPONSE);
      if (String(url).includes('/admin/travel/dashboard'))
        return Promise.resolve(TRAVEL_DASHBOARD_RESPONSE);
      return Promise.resolve({});
    });
    render(<AdminDashboard />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('dashProbationEmpty')).toBeDefined();
    });
    // Table headers must not appear when there are no employees
    expect(screen.queryByText('dashColName')).toBeNull();
    expect(screen.queryByText('dashColEndDate')).toBeNull();
  });

  it('renders the contract ending soon card with employee rows', async () => {
    mockAllEndpoints();
    render(<AdminDashboard />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('dashContractEndingSoon')).toBeDefined();
    });
    expect(screen.getByText('Dani Kurniawan')).toBeDefined();
    expect(screen.getByText('contract_2')).toBeDefined();
  });

  it('shows empty message when contract ending soon list is empty', async () => {
    const emptyResponse = {
      dashboard: {
        ...EMP_DASHBOARD_RESPONSE.dashboard,
        contractEndingSoon: [],
      },
    };
    mockApiFetch.mockImplementation((url: string) => {
      if (String(url).includes('/admin/employees/dashboard')) return Promise.resolve(emptyResponse);
      if (String(url).includes('/admin/leave/calendar'))
        return Promise.resolve(LEAVE_CALENDAR_RESPONSE);
      if (String(url).includes('/admin/leave/dashboard'))
        return Promise.resolve(LEAVE_DASHBOARD_RESPONSE);
      if (String(url).includes('/admin/reimbursement/dashboard'))
        return Promise.resolve(REIMBURSEMENT_DASHBOARD_RESPONSE);
      if (String(url).includes('/admin/travel/dashboard'))
        return Promise.resolve(TRAVEL_DASHBOARD_RESPONSE);
      return Promise.resolve({});
    });
    render(<AdminDashboard />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('dashContractEndingEmpty')).toBeDefined();
    });
  });

  it('renders the leave usage widget with country averages and top-5', async () => {
    mockAllEndpoints();
    render(<AdminDashboard />, { wrapper: buildWrapper() });

    await waitFor(() => {
      // Card title is "dashLeaveUsage — dashLeaveYear <year>", use regex partial match
      expect(screen.getByText(/dashLeaveUsage/)).toBeDefined();
    });
    expect(screen.getByText('Bob Jones')).toBeDefined();
    expect(screen.getByText('Carol Tan')).toBeDefined();
  });

  it('shows no-data message when leave usage arrays are empty', async () => {
    const emptyLeaveResponse = {
      dashboard: {
        ...EMP_DASHBOARD_RESPONSE.dashboard,
        leaveUsage: {
          year: 2026,
          byCountry: [],
          top5: [],
        },
      },
    };
    mockApiFetch.mockImplementation((url: string) => {
      if (String(url).includes('/admin/employees/dashboard'))
        return Promise.resolve(emptyLeaveResponse);
      if (String(url).includes('/admin/leave/calendar'))
        return Promise.resolve(LEAVE_CALENDAR_RESPONSE);
      if (String(url).includes('/admin/leave/dashboard'))
        return Promise.resolve(LEAVE_DASHBOARD_RESPONSE);
      if (String(url).includes('/admin/reimbursement/dashboard'))
        return Promise.resolve(REIMBURSEMENT_DASHBOARD_RESPONSE);
      if (String(url).includes('/admin/travel/dashboard'))
        return Promise.resolve(TRAVEL_DASHBOARD_RESPONSE);
      return Promise.resolve({});
    });
    render(<AdminDashboard />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('dashNoLeaveData')).toBeDefined();
    });
  });

  it('shows error banner when employee API call fails', async () => {
    mockApiFetch.mockImplementation((url: string) => {
      if (String(url).includes('/admin/employees/dashboard'))
        return Promise.reject(new Error('network error'));
      if (String(url).includes('/admin/leave/calendar'))
        return Promise.resolve(LEAVE_CALENDAR_RESPONSE);
      if (String(url).includes('/admin/leave/dashboard'))
        return Promise.resolve(LEAVE_DASHBOARD_RESPONSE);
      if (String(url).includes('/admin/reimbursement/dashboard'))
        return Promise.resolve(REIMBURSEMENT_DASHBOARD_RESPONSE);
      if (String(url).includes('/admin/travel/dashboard'))
        return Promise.resolve(TRAVEL_DASHBOARD_RESPONSE);
      return Promise.resolve({});
    });
    render(<AdminDashboard />, { wrapper: buildWrapper() });

    await waitFor(() => {
      // getUserMessage mock returns 'unexpectedError' for non-ApiError.
      // Error shows in all 4 employee cards (headcount, probation, leave usage, birthdays).
      const errorBanners = screen.getAllByText('unexpectedError');
      expect(errorBanners.length).toBeGreaterThan(0);
    });
  });

  it('calls the correct employee dashboard API endpoint', async () => {
    mockAllEndpoints();
    render(<AdminDashboard />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith('/admin/employees/dashboard');
    });
  });

  it('calls the leave dashboard endpoint', async () => {
    mockAllEndpoints();
    render(<AdminDashboard />, { wrapper: buildWrapper() });

    await waitFor(() => {
      const calls = mockApiFetch.mock.calls.map((c) => c[0] as string);
      expect(calls.some((url) => url.includes('/admin/leave/dashboard'))).toBe(true);
    });
  });

  it('calls the travel dashboard endpoint', async () => {
    mockAllEndpoints();
    render(<AdminDashboard />, { wrapper: buildWrapper() });

    await waitFor(() => {
      const calls = mockApiFetch.mock.calls.map((c) => c[0] as string);
      expect(calls.some((url) => url.includes('/admin/travel/dashboard'))).toBe(true);
    });
  });
});
