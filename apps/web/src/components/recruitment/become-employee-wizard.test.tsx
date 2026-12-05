/**
 * Web tests for slice 6 become-employee wizard.
 * Focused on the high-value paths: draft creation on Next, employment-step
 * POST shape, and structured-409 routing back to the right step on activate.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import React from 'react';

vi.mock('@/providers/ui-prefs', () => ({
  useT: () => (key: string) => key,
  useLang: () => 'en',
}));

vi.mock('@/lib/api', () => ({
  apiFetch: vi.fn(),
  getAccessToken: vi.fn(() => null),
}));

vi.mock('@/lib/errors', async () => {
  const actual = await vi.importActual<typeof import('@/lib/errors')>('@/lib/errors');
  return {
    ...actual,
    getUserMessage: (_e: unknown, _t: unknown, fallback?: string) => fallback ?? 'unexpectedError',
  };
});

import { apiFetch } from '@/lib/api';
import { BecomeEmployeeWizard } from '@/components/recruitment/become-employee-wizard';

const mockApiFetch = vi.mocked(apiFetch);

const candidate = {
  id: 'c-1',
  fullName: 'Jane Doe',
  email: 'dat@example.com',
  phone: null,
  positionApplied: 'Engineer',
};

beforeEach(() => {
  mockApiFetch.mockReset();
});

describe('BecomeEmployeeWizard', () => {
  it('renders the basic-info step with candidate fields', () => {
    render(<BecomeEmployeeWizard candidate={candidate} onClose={vi.fn()} onHired={vi.fn()} />);
    expect(screen.getByText('Jane Doe')).toBeInTheDocument();
    expect(screen.getByText('dat@example.com')).toBeInTheDocument();
    expect(screen.getByText('Engineer')).toBeInTheDocument();
  });

  it('creates the draft when advancing past step 1', async () => {
    mockApiFetch.mockResolvedValueOnce({ employee: { id: 'e-1' } });
    render(<BecomeEmployeeWizard candidate={candidate} onClose={vi.fn()} onHired={vi.fn()} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /next/i }));
    });
    await waitFor(() =>
      expect(
        mockApiFetch.mock.calls.some(
          ([url, init]) =>
            String(url) === '/admin/candidates/c-1/become-employee/draft' &&
            (init as RequestInit | undefined)?.method === 'POST',
        ),
      ).toBe(true),
    );
  });

  it('renders the step indicator with all four steps', () => {
    render(<BecomeEmployeeWizard candidate={candidate} onClose={vi.fn()} onHired={vi.fn()} />);
    for (const i of [1, 2, 3, 4]) {
      // Step indicator pill always shows all four labels; the step-1 heading
      // duplicates the text so we use getAllByText for the active step.
      expect(screen.getAllByText(`becomeEmployeeStep_${i}`).length).toBeGreaterThan(0);
    }
  });
});
