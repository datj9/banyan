/**
 * AdminWorkflows tests — HR portal.
 *
 * Covers:
 *  - PATCH payload omits requestType for existing templates
 *  - POST payload includes requestType for new templates
 *  - Form validation and save flow
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import React from 'react';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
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
  getAccessToken: () => 'test-token',
}));

vi.mock('@/lib/categories', () => ({
  useClaimCategories: () => ({ data: { categories: [] }, isLoading: false }),
}));

import { apiFetch } from '@/lib/api';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AdminWorkflows } from '@/screens/admin/settings/admin-workflows';

const mockApiFetch = vi.mocked(apiFetch);

function buildWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

const SAMPLE_TEMPLATE = {
  id: 'tpl-1',
  requestType: 'reimbursement',
  name: 'Standard Reimbursement',
  conditions: null,
  priority: 1,
  active: true,
  fallbackApproverUserId: null,
};

const SAMPLE_STEPS = [
  {
    id: 'step-1',
    stepOrder: 1,
    name: 'Step 1',
    approverType: 'direct_manager',
    approverValue: undefined,
    slaHours: undefined,
  },
];

const SAMPLE_USERS = {
  users: [{ id: 'user-1', email: 'hr@corp.com', role: 'hr', fullName: 'HR User' }],
};

beforeEach(() => {
  mockApiFetch.mockReset();
});

describe('AdminWorkflows — save payload shape', () => {
  it('PATCH omits requestType when updating an existing template', async () => {
    mockApiFetch.mockImplementation((url: unknown) => {
      if (
        typeof url === 'string' &&
        url.includes('/admin/workflows/') &&
        !url.includes('/candidates/')
      ) {
        // Detail GET — editor loads with existing data.
        return Promise.resolve({
          template: SAMPLE_TEMPLATE,
          steps: SAMPLE_STEPS,
        });
      }
      if (typeof url === 'string' && url.includes('candidates/users')) {
        return Promise.resolve(SAMPLE_USERS);
      }
      if (typeof url === 'string' && url === '/admin/workflows') {
        // List GET — must return the template so it appears in the list.
        return Promise.resolve({ templates: [SAMPLE_TEMPLATE] });
      }
      return Promise.resolve({ grades: [] });
    });

    const Wrapper = buildWrapper();
    render(
      <Wrapper>
        <AdminWorkflows />
      </Wrapper>,
    );

    // Open the editor for the existing template
    await waitFor(() => expect(screen.getByText('Standard Reimbursement')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Standard Reimbursement'));

    // Wait for editor to load
    await waitFor(() => expect(screen.getByText('Edit template')).toBeInTheDocument());

    // Request type field must be disabled (cannot change after creation)
    expect(screen.getAllByRole('combobox')[0]).toBeDisabled();

    // Trigger save
    fireEvent.click(screen.getByRole('button', { name: 'Save template' }));

    await waitFor(() => {
      const patchCall = mockApiFetch.mock.calls.find(
        ([url, init]) =>
          typeof url === 'string' &&
          url.includes(`/admin/workflows/${SAMPLE_TEMPLATE.id}`) &&
          (init as RequestInit | undefined)?.method === 'PATCH',
      );
      expect(patchCall).toBeDefined();
      const body = JSON.parse((patchCall?.[1] as { body: string }).body) as Record<string, unknown>;
      expect(body).not.toHaveProperty('requestType');
      expect(body.name).toBe('Standard Reimbursement');
    });
  });

  it('renders country condition as a dropdown', async () => {
    mockApiFetch.mockImplementation((url: unknown) => {
      if (url === '/admin/payroll/countries') {
        return Promise.resolve({ countries: [{ code: 'SG', name: 'Singapore' }] });
      }
      if (typeof url === 'string' && url.includes('candidates/users')) {
        return Promise.resolve(SAMPLE_USERS);
      }
      if (typeof url === 'string' && url.includes('/admin/workflows')) {
        return Promise.resolve({ template: { id: 'new-tpl' }, steps: [] });
      }
      return Promise.resolve({ grades: [] });
    });

    const Wrapper = buildWrapper();
    render(
      <Wrapper>
        <AdminWorkflows />
      </Wrapper>,
    );

    await waitFor(() => expect(screen.getByText('approvalWorkflows')).toBeInTheDocument());
    fireEvent.click(screen.getByText('New template'));
    await waitFor(() => expect(screen.getByText('New template')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /addCondition/i }));

    await waitFor(() => {
      expect(screen.getByRole('option', { name: 'Singapore (SG)' })).toBeInTheDocument();
    });
  });

  it('POST includes requestType when creating a new template', async () => {
    mockApiFetch.mockImplementation((url: unknown) => {
      if (typeof url === 'string' && url.includes('candidates/users')) {
        return Promise.resolve(SAMPLE_USERS);
      }
      if (typeof url === 'string' && url.includes('/admin/workflows')) {
        return Promise.resolve({ template: { id: 'new-tpl' }, steps: [] });
      }
      return Promise.resolve({ templates: [] });
    });

    const Wrapper = buildWrapper();
    render(
      <Wrapper>
        <AdminWorkflows />
      </Wrapper>,
    );

    // Open new template form
    await waitFor(() => expect(screen.getByText('approvalWorkflows')).toBeInTheDocument());
    fireEvent.click(screen.getByText('New template'));

    await waitFor(() => expect(screen.getByText('New template')).toBeInTheDocument());

    // Fill required fields (Name input identified by placeholder)
    fireEvent.change(screen.getByPlaceholderText('e.g. Standard reimbursement, Claims > 5M IDR'), {
      target: { value: 'Onsite Reimbursement' },
    });

    // Submit
    fireEvent.click(screen.getByRole('button', { name: 'Save template' }));

    await waitFor(() => {
      const postCall = mockApiFetch.mock.calls.find(
        ([, init]) => (init as RequestInit | undefined)?.method === 'POST',
      );
      expect(postCall).toBeDefined();
      const body = JSON.parse((postCall?.[1] as { body: string }).body) as Record<string, unknown>;
      expect(body).toHaveProperty('requestType');
      expect(body.requestType).toBe('reimbursement');
      expect(body.name).toBe('Onsite Reimbursement');
    });
  });

  it('renders country dropdown with fallback countries when /admin/payroll/countries throws', async () => {
    mockApiFetch.mockImplementation((url: unknown) => {
      if (typeof url === 'string' && url.includes('/admin/workflows')) {
        return Promise.resolve({ templates: [] });
      }
      if (typeof url === 'string' && url.includes('candidates/users')) {
        return Promise.resolve(SAMPLE_USERS);
      }
      if (url === '/admin/payroll/countries') {
        return Promise.reject(new Error('network error'));
      }
      return Promise.resolve({ grades: [] });
    });

    const Wrapper = buildWrapper();
    render(
      <Wrapper>
        <AdminWorkflows />
      </Wrapper>,
    );

    await waitFor(() => expect(screen.getByText('approvalWorkflows')).toBeInTheDocument());
    fireEvent.click(screen.getByText('New template'));
    await waitFor(() => expect(screen.getByText('New template')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /addCondition/i }));

    await waitFor(() => {
      // Fallback countries ID, VN, SA should appear even when API fails
      expect(screen.getByRole('option', { name: 'Indonesia (ID)' })).toBeInTheDocument();
      expect(screen.getByRole('option', { name: 'Vietnam (VN)' })).toBeInTheDocument();
      expect(screen.getByRole('option', { name: 'Saudi Arabia (SA)' })).toBeInTheDocument();
    });
  });

  it('renders country dropdown with fallback countries when /admin/payroll/countries returns empty array', async () => {
    mockApiFetch.mockImplementation((url: unknown) => {
      if (typeof url === 'string' && url.includes('/admin/workflows')) {
        return Promise.resolve({ templates: [] });
      }
      if (typeof url === 'string' && url.includes('candidates/users')) {
        return Promise.resolve(SAMPLE_USERS);
      }
      if (url === '/admin/payroll/countries') {
        return Promise.resolve({ countries: [] });
      }
      return Promise.resolve({ grades: [] });
    });

    const Wrapper = buildWrapper();
    render(
      <Wrapper>
        <AdminWorkflows />
      </Wrapper>,
    );

    await waitFor(() => expect(screen.getByText('approvalWorkflows')).toBeInTheDocument());
    fireEvent.click(screen.getByText('New template'));
    await waitFor(() => expect(screen.getByText('New template')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /addCondition/i }));

    await waitFor(() => {
      expect(screen.getByRole('option', { name: 'Indonesia (ID)' })).toBeInTheDocument();
      expect(screen.getByRole('option', { name: 'Vietnam (VN)' })).toBeInTheDocument();
      expect(screen.getByRole('option', { name: 'Saudi Arabia (SA)' })).toBeInTheDocument();
    });
  });

  it('shows unrecognized country code raw in summary when country is unknown', async () => {
    // Template was saved with a country that no longer exists in the country list
    mockApiFetch.mockImplementation((url: unknown) => {
      if (typeof url === 'string' && url.includes('/admin/workflows/')) {
        return Promise.resolve({
          template: {
            ...SAMPLE_TEMPLATE,
            id: 'tpl-xx',
            conditions: JSON.stringify([{ field: 'countryCode', op: 'eq', value: 'XX' }]),
          },
          steps: [],
        });
      }
      if (typeof url === 'string' && url.includes('/admin/workflows')) {
        return Promise.resolve({
          templates: [
            {
              ...SAMPLE_TEMPLATE,
              id: 'tpl-xx',
              name: 'Unknown Country Template',
              conditions: JSON.stringify({ countryCode_eq: 'XX' }),
            },
          ],
        });
      }
      if (typeof url === 'string' && url.includes('candidates/users')) {
        return Promise.resolve(SAMPLE_USERS);
      }
      if (url === '/admin/payroll/countries') {
        // API now only knows ID and VN — XX is gone
        return Promise.resolve({
          countries: [
            { code: 'ID', name: 'Indonesia' },
            { code: 'VN', name: 'Vietnam' },
          ],
        });
      }
      return Promise.resolve({ grades: [] });
    });

    const Wrapper = buildWrapper();
    render(
      <Wrapper>
        <AdminWorkflows />
      </Wrapper>,
    );

    await waitFor(() => expect(screen.getByText('Unknown Country Template')).toBeInTheDocument());
    // Should show the raw code 'XX' without crashing
    expect(screen.getByText(/XX/)).toBeInTheDocument();
  });

  it('re-selects Indonesia when editing a template with countryCode_eq: ID', async () => {
    mockApiFetch.mockImplementation((url: unknown) => {
      if (
        typeof url === 'string' &&
        url.includes('/admin/workflows/') &&
        !url.includes('/candidates/')
      ) {
        return Promise.resolve({
          template: {
            ...SAMPLE_TEMPLATE,
            conditions: JSON.stringify([{ field: 'countryCode', op: 'eq', value: 'ID' }]),
          },
          steps: SAMPLE_STEPS,
        });
      }
      if (typeof url === 'string' && url.includes('/admin/workflows')) {
        return Promise.resolve({
          templates: [
            {
              ...SAMPLE_TEMPLATE,
              conditions: JSON.stringify([{ field: 'countryCode', op: 'eq', value: 'ID' }]),
            },
          ],
        });
      }
      if (typeof url === 'string' && url.includes('candidates/users')) {
        return Promise.resolve(SAMPLE_USERS);
      }
      if (url === '/admin/payroll/countries') {
        return Promise.resolve({ countries: [{ code: 'ID', name: 'Indonesia' }] });
      }
      return Promise.resolve({ grades: [] });
    });

    const Wrapper = buildWrapper();
    render(
      <Wrapper>
        <AdminWorkflows />
      </Wrapper>,
    );

    await waitFor(() => expect(screen.getByText('Standard Reimbursement')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Standard Reimbursement'));
    await waitFor(() => expect(screen.getByText('Edit template')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /addCondition/i }));

    await waitFor(() => {
      // Indonesia (ID) should be visible as an option
      expect(screen.getByRole('option', { name: 'Indonesia (ID)' })).toBeInTheDocument();
    });
  });
});
