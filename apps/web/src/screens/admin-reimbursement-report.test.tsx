/**
 * Component tests for AdminReimbursementReport screen (HR-14).
 *
 * Covers:
 *  - Filter panel renders all filter controls
 *  - Results table renders with mock data
 *  - Empty state when rows array is empty
 *  - Error state when API fails (including 403)
 *  - Export CSV button enabled/disabled behaviour
 *  - CSV export error surfacing (review finding #4)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
}));

vi.mock('@/providers/ui-prefs', () => ({
  useT: () => (key: string) => key,
}));

vi.mock('@/lib/api', () => ({
  apiFetch: vi.fn(),
  getAccessToken: () => 'test-token',
}));

vi.mock('@/lib/errors', () => ({
  getUserMessage: (_e: unknown, _t: unknown, fallback?: string) => fallback ?? 'error',
}));

import { apiFetch } from '@/lib/api';
import { AdminReimbursementReport } from '@/screens/admin/reports/admin-reimbursement-report';

const mockApiFetch = vi.mocked(apiFetch);

function buildWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

const SAMPLE_ROWS = [
  {
    month: '2026-01',
    status: 'approved',
    employeeCode: 'EMP001',
    employeeName: 'Alice Smith',
    costCenter: 'Engineering',
    country: 'ID',
    category: 'travel',
    currency: 'IDR',
    count: 5,
    total: 2500000,
  },
  {
    month: '2026-01',
    status: 'pending',
    employeeCode: 'EMP002',
    employeeName: 'Bob',
    costCenter: null,
    country: 'VN',
    category: 'meals',
    currency: 'VND',
    count: 3,
    total: 900000,
  },
];

beforeEach(() => {
  vi.clearAllMocks();
});

// ─── Filter panel ─────────────────────────────────────────────────────────────

describe('AdminReimbursementReport — filter panel', () => {
  it('renders the filter section landmark', async () => {
    mockApiFetch.mockResolvedValue({ rows: [] });
    render(<AdminReimbursementReport />, { wrapper: buildWrapper() });

    const filterSection = document.querySelector('[aria-label="report-filters"]');
    expect(filterSection).not.toBeNull();
  });

  it('renders Apply filters button', () => {
    mockApiFetch.mockResolvedValue({ rows: [] });
    render(<AdminReimbursementReport />, { wrapper: buildWrapper() });

    expect(screen.getByRole('button', { name: 'reimbReportApplyFilters' })).toBeDefined();
  });

  it('renders Clear filters button', () => {
    mockApiFetch.mockResolvedValue({ rows: [] });
    render(<AdminReimbursementReport />, { wrapper: buildWrapper() });

    expect(screen.getByRole('button', { name: 'reimbReportClearFilters' })).toBeDefined();
  });

  it('renders Export CSV button', () => {
    mockApiFetch.mockResolvedValue({ rows: [] });
    render(<AdminReimbursementReport />, { wrapper: buildWrapper() });

    expect(screen.getByRole('button', { name: 'reimbReportExportCsv' })).toBeDefined();
  });

  it('Export CSV button is disabled when rows are empty', async () => {
    mockApiFetch.mockResolvedValue({ rows: [] });
    render(<AdminReimbursementReport />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('reimbReportNoRows')).toBeDefined();
    });

    const exportBtn = screen.getByRole('button', { name: 'reimbReportExportCsv' });
    expect((exportBtn as HTMLButtonElement).disabled).toBe(true);
  });
});

// ─── Results table with mock data ─────────────────────────────────────────────

describe('AdminReimbursementReport — results table', () => {
  it('renders data rows from API response', async () => {
    mockApiFetch.mockResolvedValue({ rows: SAMPLE_ROWS });
    render(<AdminReimbursementReport />, { wrapper: buildWrapper() });

    // Both rows share '2026-01' month — use getAllByText
    await waitFor(() => {
      const monthCells = screen.getAllByText('2026-01');
      expect(monthCells.length).toBeGreaterThanOrEqual(1);
    });

    expect(screen.getByText('Engineering')).toBeDefined();
    expect(screen.getByText('IDR')).toBeDefined();
  });

  it('renders null cost center as em-dash', async () => {
    mockApiFetch.mockResolvedValue({ rows: SAMPLE_ROWS });
    render(<AdminReimbursementReport />, { wrapper: buildWrapper() });

    await waitFor(() => {
      const monthCells = screen.getAllByText('2026-01');
      expect(monthCells.length).toBeGreaterThanOrEqual(1);
    });

    // The second row has null costCenter — displayed as "—"
    const dashes = screen.getAllByText('—');
    expect(dashes.length).toBeGreaterThanOrEqual(1);
  });

  it('shows empty state when rows array is empty', async () => {
    mockApiFetch.mockResolvedValue({ rows: [] });
    render(<AdminReimbursementReport />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('reimbReportNoRows')).toBeDefined();
    });
  });

  it('Export CSV button is enabled when rows are present', async () => {
    mockApiFetch.mockResolvedValue({ rows: SAMPLE_ROWS });
    render(<AdminReimbursementReport />, { wrapper: buildWrapper() });

    await waitFor(() => {
      const monthCells = screen.getAllByText('2026-01');
      expect(monthCells.length).toBeGreaterThanOrEqual(1);
    });

    const exportBtn = screen.getByRole('button', { name: 'reimbReportExportCsv' });
    expect((exportBtn as HTMLButtonElement).disabled).toBe(false);
  });
});

// ─── Error state ──────────────────────────────────────────────────────────────

describe('AdminReimbursementReport — error state', () => {
  it('shows error message when API call fails', async () => {
    mockApiFetch.mockRejectedValue(new Error('Network error'));
    render(<AdminReimbursementReport />, { wrapper: buildWrapper() });

    await waitFor(() => {
      // getUserMessage mock returns the fallback (reimbReportLoadError)
      expect(screen.getByText('reimbReportLoadError')).toBeDefined();
    });
  });

  it('shows error message on 403 (non-admin access)', async () => {
    const err = new Error('403 Forbidden');
    (err as Error & { status?: number }).status = 403;
    mockApiFetch.mockRejectedValue(err);
    render(<AdminReimbursementReport />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('reimbReportLoadError')).toBeDefined();
    });
  });
});

// ─── Filter interaction ───────────────────────────────────────────────────────

describe('AdminReimbursementReport — filter interaction', () => {
  it('clicking Clear filters resets draft inputs', async () => {
    mockApiFetch.mockResolvedValue({ rows: [] });
    render(<AdminReimbursementReport />, { wrapper: buildWrapper() });

    // Find month inputs and set a value
    const monthInputs = document.querySelectorAll('input[type="month"]');
    if (monthInputs[0]) {
      fireEvent.change(monthInputs[0], { target: { value: '2026-01' } });
    }

    // Click clear
    fireEvent.click(screen.getByRole('button', { name: 'reimbReportClearFilters' }));

    // Input should be cleared
    if (monthInputs[0]) {
      expect((monthInputs[0] as HTMLInputElement).value).toBe('');
    }
  });

  it('clicking Apply filters triggers a new API call with filter params', async () => {
    mockApiFetch.mockResolvedValue({ rows: [] });
    render(<AdminReimbursementReport />, { wrapper: buildWrapper() });

    // Initial mount fires the report query plus the claim-category lookup.
    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith(
        expect.stringContaining('/admin/reimbursement-reports'),
      );
    });

    // Change a filter and apply
    const monthInputs = document.querySelectorAll('input[type="month"]');
    if (monthInputs[0]) {
      fireEvent.change(monthInputs[0], { target: { value: '2026-02' } });
    }
    fireEvent.click(screen.getByRole('button', { name: 'reimbReportApplyFilters' }));

    // Should trigger a new query with the new filter
    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith(expect.stringContaining('from=2026-02'));
    });
  });
});

// ─── CSV export error surfacing ───────────────────────────────────────────────

describe('AdminReimbursementReport — CSV export error', () => {
  it('shows export error message when fetch rejects', async () => {
    mockApiFetch.mockResolvedValue({ rows: SAMPLE_ROWS });

    // Mock global fetch to reject
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('Export failed: 500 Internal Server Error'));

    render(<AdminReimbursementReport />, { wrapper: buildWrapper() });

    // Wait for rows to load so the button is enabled
    await waitFor(() => {
      const monthCells = screen.getAllByText('2026-01');
      expect(monthCells.length).toBeGreaterThanOrEqual(1);
    });

    const exportBtn = screen.getByRole('button', { name: 'reimbReportExportCsv' });

    await act(async () => {
      fireEvent.click(exportBtn);
    });

    await waitFor(() => {
      expect(screen.getByText('Export failed: 500 Internal Server Error')).toBeDefined();
    });

    fetchSpy.mockRestore();
  });

  it('shows export error when server returns non-ok status', async () => {
    mockApiFetch.mockResolvedValue({ rows: SAMPLE_ROWS });

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 400, statusText: 'Bad Request' }));

    render(<AdminReimbursementReport />, { wrapper: buildWrapper() });

    await waitFor(() => {
      const monthCells = screen.getAllByText('2026-01');
      expect(monthCells.length).toBeGreaterThanOrEqual(1);
    });

    const exportBtn = screen.getByRole('button', { name: 'reimbReportExportCsv' });

    await act(async () => {
      fireEvent.click(exportBtn);
    });

    await waitFor(() => {
      expect(screen.getByText('Export failed: 400 Bad Request')).toBeDefined();
    });

    fetchSpy.mockRestore();
  });
});

// ─── Claim category filter ────────────────────────────────────────────────────

describe('AdminReimbursementReport — claim category filter', () => {
  /** Route-aware mock: returns claim categories for the lookup, rows otherwise. */
  function mockRouted(categories: Array<{ code: string; nameEn: string; active: boolean }>) {
    mockApiFetch.mockImplementation((url: unknown) => {
      if (typeof url === 'string' && url.includes('claim-categories')) {
        return Promise.resolve({ categories });
      }
      return Promise.resolve({ rows: SAMPLE_ROWS });
    });
  }

  it('renders a claim category select populated from the lookup', async () => {
    mockRouted([
      { code: 'travel', nameEn: 'Travel', active: true },
      { code: 'meals', nameEn: 'Meals', active: true },
    ]);
    render(<AdminReimbursementReport />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith('/lookups/claim-categories');
      expect(screen.getByText('Travel')).toBeDefined();
      expect(screen.getByText('Meals')).toBeDefined();
    });
  });

  it('omits inactive categories from the dropdown', async () => {
    mockRouted([
      { code: 'travel', nameEn: 'Travel', active: true },
      { code: 'legacy', nameEn: 'Legacy', active: false },
    ]);
    render(<AdminReimbursementReport />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('Travel')).toBeDefined();
    });
    expect(screen.queryByText('Legacy')).toBeNull();
  });

  it('applies the selected category as a query param', async () => {
    mockRouted([{ code: 'travel', nameEn: 'Travel', active: true }]);
    render(<AdminReimbursementReport />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('Travel')).toBeDefined();
    });

    const categorySelect = screen
      .getAllByRole('combobox')
      .find((el) => (el as HTMLSelectElement).querySelector('option[value="travel"]'));
    expect(categorySelect).toBeDefined();
    fireEvent.change(categorySelect as HTMLSelectElement, { target: { value: 'travel' } });
    fireEvent.click(screen.getByRole('button', { name: 'reimbReportApplyFilters' }));

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith(expect.stringContaining('category=travel'));
    });
  });
});
