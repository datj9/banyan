import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
}));

vi.mock('@/providers/ui-prefs', () => ({
  useT: () => (key: string) => key,
}));

vi.mock('@/lib/errors', () => ({
  getUserMessage: (_err: unknown, _t: unknown, fallback?: string) => fallback ?? 'error',
}));

vi.mock('@/lib/api', () => ({
  apiFetch: vi.fn(),
}));

import { apiFetch } from '@/lib/api';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  AdminNotifications,
  type NotificationRow,
} from '@/screens/admin/settings/admin-notifications';

const mockApiFetch = vi.mocked(apiFetch);

function buildWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

const MOCK_NOTIFICATIONS: NotificationRow[] = [
  {
    key: 'payslip_password',
    name: 'Payslip password delivery',
    description: 'Sends the PDF password to the employee after a pay run is released.',
    trigger: 'Pay run released',
    category: 'payroll',
    channel: 'email',
    enabled: true,
  },
  {
    key: 'finance_digest',
    name: 'Finance weekly digest',
    description: 'Sends a monthly payroll summary to all HR users.',
    trigger: 'Scheduled weekly (cron)',
    category: 'finance',
    channel: 'email',
    enabled: false,
  },
  {
    key: 'overdue_escalation',
    name: 'Overdue approval escalation',
    description: 'Notifies approvers when reimbursement claims are pending more than 3 days.',
    trigger: 'Scheduled daily (cron)',
    category: 'approvals',
    channel: 'email',
    enabled: true,
  },
  {
    key: 'approver_digest',
    name: 'Approver pending digest',
    description: 'Sends a summary of pending approvals to each approver.',
    trigger: 'Scheduled weekly (cron)',
    category: 'approvals',
    channel: 'email',
    enabled: true,
  },
  {
    key: 'offer_delivery',
    name: 'Offer letter delivery',
    description: 'Emails the signed offer letter PDF to the candidate.',
    trigger: 'HR clicks Send Offer',
    category: 'recruitment',
    channel: 'email',
    enabled: false,
  },
  {
    key: 'candidate_reject',
    name: 'Candidate rejection letter',
    description: 'Emails the rejection letter PDF to the candidate.',
    trigger: 'HR clicks Reject candidate',
    category: 'recruitment',
    channel: 'email',
    enabled: true,
  },
];

beforeEach(() => {
  vi.clearAllMocks();
});

describe('AdminNotifications', () => {
  it('renders all 6 notification rows from GET response', async () => {
    mockApiFetch.mockResolvedValue(MOCK_NOTIFICATIONS);

    render(<AdminNotifications />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('Payslip password delivery')).toBeDefined();
      expect(screen.getByText('Finance weekly digest')).toBeDefined();
      expect(screen.getByText('Overdue approval escalation')).toBeDefined();
      expect(screen.getByText('Approver pending digest')).toBeDefined();
      expect(screen.getByText('Offer letter delivery')).toBeDefined();
      expect(screen.getByText('Candidate rejection letter')).toBeDefined();
    });
  });

  it('calls GET /admin/notifications on mount', async () => {
    mockApiFetch.mockResolvedValue(MOCK_NOTIFICATIONS);

    render(<AdminNotifications />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith('/admin/notifications');
    });
  });

  it('calls PATCH /admin/notifications/:key with correct body when toggling a row', async () => {
    mockApiFetch.mockImplementation((url: string, init?: RequestInit) => {
      if (!init?.method || init.method === 'GET') {
        return Promise.resolve(MOCK_NOTIFICATIONS);
      }
      return Promise.resolve({ key: 'finance_digest', enabled: true });
    });

    render(<AdminNotifications />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('Finance weekly digest')).toBeDefined();
    });

    // Finance digest is disabled (enabled: false) — click its toggle to enable
    const toggleButton = screen.getByRole('switch', { name: 'Finance weekly digest' });
    fireEvent.click(toggleButton);

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith('/admin/notifications/finance_digest', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: true }),
      });
    });
  });

  it('calls POST /admin/notifications/disable-all when Disable all clicked', async () => {
    mockApiFetch.mockImplementation((url: string, init?: RequestInit) => {
      if (!init?.method || init.method === 'GET') {
        return Promise.resolve(MOCK_NOTIFICATIONS);
      }
      return Promise.resolve({ enabled: false });
    });

    render(<AdminNotifications />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('Payslip password delivery')).toBeDefined();
    });

    const disableAllButton = screen.getByText('disableAll');
    fireEvent.click(disableAllButton);

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith('/admin/notifications/disable-all', {
        method: 'POST',
      });
    });
  });

  it('calls POST /admin/notifications/enable-all when Enable all clicked', async () => {
    mockApiFetch.mockImplementation((url: string, init?: RequestInit) => {
      if (!init?.method || init.method === 'GET') {
        return Promise.resolve(MOCK_NOTIFICATIONS);
      }
      return Promise.resolve({ enabled: true });
    });

    render(<AdminNotifications />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('Payslip password delivery')).toBeDefined();
    });

    const enableAllButton = screen.getByText('enableAll');
    fireEvent.click(enableAllButton);

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith('/admin/notifications/enable-all', {
        method: 'POST',
      });
    });
  });

  it('renders error alert when GET fails', async () => {
    mockApiFetch.mockRejectedValue(new Error('Network error'));

    render(<AdminNotifications />, { wrapper: buildWrapper() });

    await waitFor(() => {
      const alerts = screen.getAllByRole('alert');
      expect(alerts.length).toBeGreaterThan(0);
    });
  });

  it('renders toggle switches with correct checked state for each row', async () => {
    mockApiFetch.mockResolvedValue(MOCK_NOTIFICATIONS);

    render(<AdminNotifications />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('Payslip password delivery')).toBeDefined();
    });

    const enabledToggle = screen.getByRole('switch', { name: 'Payslip password delivery' });
    const disabledToggle = screen.getByRole('switch', { name: 'Finance weekly digest' });

    expect(enabledToggle.getAttribute('aria-checked')).toBe('true');
    expect(disabledToggle.getAttribute('aria-checked')).toBe('false');
  });
});
