/**
 * Component tests for LeaveDetail — proves the screen:
 *   1. Renders leave info from the new GET /leave/:id endpoint
 *   2. Shows the "Submitted by" row when the viewer is the owner
 *   3. Shows the "Submitted by" row when the viewer is an approver (not owner)
 *   4. Renders the WorkflowProgress (proof that approvers list is wired)
 *   5. Uses wrapping detail rows for long values
 *
 * WorkflowProgress is mocked because its real query lives in workflow.controller —
 * we only care that LeaveDetail mounts it with the right props.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import React from 'react';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({ id: 'leave-123' }),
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
import { LeaveDetail } from '@/screens/leave/leave';

const mockApiFetch = vi.mocked(apiFetch);

function buildWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

const LEAVE_REQUEST = {
  id: 'leave-123',
  employeeId: 'emp-alice',
  leaveType: 'annual',
  startDate: '2026-06-01',
  endDate: '2026-06-03',
  dayPortion: 'full' as const,
  status: 'pending' as const,
  submittedAt: '2026-05-15',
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
    if (path === '/leave/leave-123') {
      return Promise.resolve({ request: LEAVE_REQUEST, employee: EMPLOYEE });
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

describe('LeaveDetail — renders leave info', () => {
  it('shows the leave id slice and workflow progress component', async () => {
    mockDetailAndMe('emp-alice');
    render(<LeaveDetail />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByTestId('workflow-progress-mock').textContent).toBe('mock:leave:leave-123');
    });
  });

  it('includes start, end, dayPortion, and submittedOn rows', async () => {
    mockDetailAndMe('emp-alice');
    render(<LeaveDetail />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('startDate')).toBeDefined();
      expect(screen.getByText('endDate')).toBeDefined();
      expect(screen.getByText('dayPortion')).toBeDefined();
      expect(screen.getByText('submittedOn')).toBeDefined();
    });
  });
});

describe('LeaveDetail — submittedBy visibility', () => {
  it('shows "submittedBy" and cost center rows when the viewer is the leave owner', async () => {
    mockDetailAndMe('emp-alice'); // viewer === owner
    render(<LeaveDetail />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('submittedBy')).toBeDefined();
      expect(screen.getByText('Alice Example (RKS-A1B2)')).toBeDefined();
      expect(screen.getByText('costCenter')).toBeDefined();
      expect(screen.getByText('Operations')).toBeDefined();
      expect(screen.getByText('Alice Example (RKS-A1B2)').className).toContain('break-words');
    });
  });

  it('shows "submittedBy" row to an approver who is not the owner', async () => {
    mockDetailAndMe('emp-bob', 'manager'); // viewer != owner
    render(<LeaveDetail />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('submittedBy')).toBeDefined();
      expect(screen.getByText('Alice Example (RKS-A1B2)')).toBeDefined();
    });
  });
});

describe('LeaveDetail — cancel button honours extraRoles', () => {
  it('shows cancelLeave to a non-owner whose extraRoles include hr', async () => {
    mockDetailAndMe('emp-bob', 'employee', ['hr']);
    render(<LeaveDetail />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'cancelLeave' })).toBeDefined();
    });
  });

  it('hides cancelLeave from a non-owner employee with no extra roles', async () => {
    mockDetailAndMe('emp-bob', 'employee', []);
    render(<LeaveDetail />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('startDate')).toBeDefined();
    });
    expect(screen.queryByRole('button', { name: 'cancelLeave' })).toBeNull();
  });
});
