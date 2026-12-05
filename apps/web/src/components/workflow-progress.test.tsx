/**
 * Tests for WorkflowProgress empty-state and error rendering.
 *
 * Previously the component silently returned null on 404, so the travel detail
 * screen looked like it was missing the "Approval progress" card. We now render
 * an explicit empty-state card so the submitter can see *why* no approvers are
 * listed.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/lib/api', () => ({
  apiFetch: vi.fn(),
}));

vi.mock('@/providers/ui-prefs', () => ({
  useT: () => (key: string) => key,
  useLang: () => 'en',
}));

vi.mock('@/providers/auth', () => ({
  useAuth: () => ({ user: null }),
}));

vi.mock('@/components/app-shell', () => ({
  mapBackendRole: () => 'employee',
  isAdminRole: () => false,
}));

vi.mock('@/lib/errors', async () => {
  const actual = await vi.importActual<typeof import('@/lib/errors')>('@/lib/errors');
  return {
    ...actual,
    getUserMessage: (_e: unknown, _t: unknown, fallback?: string) => fallback ?? 'error',
  };
});

import { apiFetch } from '@/lib/api';
import { ApiError } from '@/lib/errors';
import { WorkflowProgress } from '@/components/workflow-progress';

const mockApiFetch = vi.mocked(apiFetch);

function wrap() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('WorkflowProgress — empty state', () => {
  it('renders the empty-state card when the workflow endpoint returns 404', async () => {
    mockApiFetch.mockRejectedValueOnce(new ApiError(404, 'not found'));
    render(<WorkflowProgress requestType="travel" subjectId="trip-1" />, { wrapper: wrap() });

    await waitFor(() => {
      expect(screen.getByText('approvalProgress')).toBeDefined();
      expect(screen.getByText('noWorkflowAssigned')).toBeDefined();
      expect(screen.getByText('noWorkflowAssignedHint')).toBeDefined();
    });
  });

  it('renders the empty-state card when the response has no instance', async () => {
    mockApiFetch.mockResolvedValueOnce({
      instance: null,
      template: null,
      steps: [],
      decisions: [],
      approverProfiles: {},
    });
    render(<WorkflowProgress requestType="travel" subjectId="trip-2" />, { wrapper: wrap() });

    await waitFor(() => {
      expect(screen.getByText('noWorkflowAssigned')).toBeDefined();
    });
  });

  it('renders an error card for non-404 failures', async () => {
    mockApiFetch.mockRejectedValueOnce(new ApiError(500, 'boom'));
    render(<WorkflowProgress requestType="travel" subjectId="trip-3" />, { wrapper: wrap() });

    await waitFor(() => {
      expect(screen.getByText('workflowLoadError')).toBeDefined();
      // Empty-state copy should NOT appear on a real error.
      expect(screen.queryByText('noWorkflowAssigned')).toBeNull();
    });
  });
});
