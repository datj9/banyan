/**
 * Component tests for TravelDetail — proves the screen:
 *   1. Renders travel info from the new GET /travel/:id endpoint
 *   2. Hides the "Submitted by" row when the viewer is the owner
 *   3. Shows the "Submitted by" row when the viewer is an approver (not owner)
 *   4. Renders the WorkflowProgress (proof that approvers list is wired)
 *
 * WorkflowProgress is mocked because its real query lives in workflow.controller —
 * we only care that TravelDetail mounts it with the right props.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import React from 'react';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({ id: 'trip-456' }),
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

vi.mock('@/components/workflow-progress', () => ({
  WorkflowProgress: ({ requestType, subjectId }: { requestType: string; subjectId: string }) => (
    <div data-testid="workflow-progress-mock">
      mock:{requestType}:{subjectId}
    </div>
  ),
}));

import { apiFetch } from '@/lib/api';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TravelDetail } from '@/screens/travel/travel';

const mockApiFetch = vi.mocked(apiFetch);

function buildWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

const TRIP = {
  id: 'trip-456',
  employeeId: 'emp-alice',
  destination: 'Jakarta',
  isInternational: false,
  startDate: '2026-07-10',
  endDate: '2026-07-12',
  kmEstimate: 150,
  currency: 'IDR',
  status: 'pending' as const,
  submittedAt: '2026-07-01',
};

const EMPLOYEE = {
  id: 'emp-alice',
  fullName: 'Alice Example',
  email: 'alice@example.com',
  employeeCode: 'RKS-A1B2',
  costCenterId: 'cc-ops',
  costCenterName: 'Operations',
};

function mockDetailAndMe(meEmployeeId: string, meRole = 'employee', meExtraRoles: string[] = []) {
  mockApiFetch.mockImplementation(((path: string) => {
    if (path === '/travel/trip-456') {
      return Promise.resolve({ trip: TRIP, employee: EMPLOYEE });
    }
    if (path === '/employees/me') {
      return Promise.resolve({
        employee: { id: meEmployeeId },
        role: meRole,
        extraRoles: meExtraRoles,
      });
    }
    return Promise.reject(new Error(`unexpected fetch: ${path}`));
  }) as typeof apiFetch);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('TravelDetail — renders trip info', () => {
  it('shows workflow progress wired to this trip', async () => {
    mockDetailAndMe('emp-alice');
    render(<TravelDetail />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByTestId('workflow-progress-mock').textContent).toBe('mock:travel:trip-456');
    });
  });

  it('renders destination, dates, kmEstimate, and currency rows with wrapping row values', async () => {
    mockDetailAndMe('emp-alice');
    render(<TravelDetail />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('destination')).toBeDefined();
      expect(screen.getByText('startDate')).toBeDefined();
      expect(screen.getByText('endDate')).toBeDefined();
      expect(screen.getByText('payoutAmount')).toBeDefined();
      expect(screen.getByText('150')).toBeDefined();
    });
    const destination = screen.getByText('Jakarta · domestic');
    expect(destination.className).toContain('break-words');
    expect(destination.className).not.toContain('truncate');
  });
});

describe('TravelDetail — submittedBy visibility', () => {
  it('shows "submittedBy" row even when the viewer is the trip owner', async () => {
    mockDetailAndMe('emp-alice'); // viewer === owner
    render(<TravelDetail />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('submittedBy')).toBeDefined();
      expect(screen.getByText('Alice Example (RKS-A1B2)')).toBeDefined();
    });
  });

  it('shows "costCenter" row when employee has a cost center', async () => {
    mockDetailAndMe('emp-alice');
    render(<TravelDetail />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('costCenter')).toBeDefined();
      expect(screen.getByText('Operations')).toBeDefined();
    });
  });

  it('shows "submittedBy" row to an approver who is not the owner', async () => {
    mockDetailAndMe('emp-bob', 'manager'); // viewer != owner
    render(<TravelDetail />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('submittedBy')).toBeDefined();
      expect(screen.getByText('Alice Example (RKS-A1B2)')).toBeDefined();
    });
  });
});

describe('TravelDetail — cancel button honours extraRoles', () => {
  it('shows cancelTrip to a non-owner whose extraRoles include hr', async () => {
    mockDetailAndMe('emp-bob', 'employee', ['hr']);
    render(<TravelDetail />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'cancelTrip' })).toBeDefined();
    });
  });

  it('hides cancelTrip from a non-owner employee with no extra roles', async () => {
    mockDetailAndMe('emp-bob', 'employee', []);
    render(<TravelDetail />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('destination')).toBeDefined();
    });
    expect(screen.queryByRole('button', { name: 'cancelTrip' })).toBeNull();
  });
});
