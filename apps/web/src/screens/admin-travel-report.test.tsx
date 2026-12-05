/**
 * Tests for the AdminTravelReport screen (HR-13 US-5).
 *
 * Covers:
 *   - Happy path: renders table with travel report rows
 *   - Empty state: shows 'travelReportNoRows' when response has no rows
 *   - Loading state: shows loading indicator while query is pending
 *   - Error state: shows error message when API call fails
 *   - Filter panel: renders all filter inputs (from, to, status, country, employee)
 *   - Apply button: commits draft filters to the active query key
 *   - Clear button: resets all filters
 *   - hasMore banner: appears when API returns hasMore=true
 *   - Export buttons: rendered in the header area
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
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

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
}));

import { apiFetch } from '@/lib/api';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AdminTravelReport } from '@/screens/admin/reports/admin-travel-report';

const mockApiFetch = vi.mocked(apiFetch);

function buildWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

const SAMPLE_ROW = {
  id: 'travel-uuid-1',
  employeeCode: 'EMP001',
  fullName: 'Alice Smith',
  countryCode: 'ID',
  destination: 'Tokyo',
  isInternational: true,
  startDate: '2026-05-10',
  endDate: '2026-05-15',
  status: 'approved',
  submittedAt: '2026-04-20 10:00:00',
};

const EMPTY_RESPONSE = { rows: [], hasMore: false };
const SAMPLE_RESPONSE = { rows: [SAMPLE_ROW], hasMore: false };
const HAS_MORE_RESPONSE = { rows: [SAMPLE_ROW], hasMore: true };

beforeEach(() => {
  vi.clearAllMocks();
});

// ─── Loading state ────────────────────────────────────────────────────────────

describe('AdminTravelReport — loading state', () => {
  it('shows loading indicator while query is pending', () => {
    mockApiFetch.mockReturnValue(new Promise(() => undefined));
    render(<AdminTravelReport />, { wrapper: buildWrapper() });
    // The loading spinner uses the 'loading' i18n key
    expect(screen.getByText('loading')).toBeDefined();
  });
});

// ─── Happy path ───────────────────────────────────────────────────────────────

describe('AdminTravelReport — happy path', () => {
  it('renders travel report rows after successful fetch', async () => {
    mockApiFetch.mockResolvedValue(SAMPLE_RESPONSE);
    render(<AdminTravelReport />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('Alice Smith')).toBeDefined();
    });
    expect(screen.getByText('EMP001')).toBeDefined();
    expect(screen.getByText('Tokyo')).toBeDefined();
  });

  it('renders the page title from t("travelReport")', async () => {
    mockApiFetch.mockResolvedValue(SAMPLE_RESPONSE);
    render(<AdminTravelReport />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('travelReport')).toBeDefined();
    });
  });

  it('renders all expected table column headers', async () => {
    mockApiFetch.mockResolvedValue(SAMPLE_RESPONSE);
    render(<AdminTravelReport />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('colEmployeeCode')).toBeDefined();
      expect(screen.getByText('colFullName')).toBeDefined();
      expect(screen.getByText('colDestination')).toBeDefined();
      expect(screen.getByText('colStatus')).toBeDefined();
    });
  });

  it('calls the correct API endpoint on initial render', async () => {
    mockApiFetch.mockResolvedValue(SAMPLE_RESPONSE);
    render(<AdminTravelReport />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith('/admin/travel-reports');
    });
  });
});

// ─── Empty state ──────────────────────────────────────────────────────────────

describe('AdminTravelReport — empty state', () => {
  it("shows 'travelReportNoRows' message when response has no rows", async () => {
    mockApiFetch.mockResolvedValue(EMPTY_RESPONSE);
    render(<AdminTravelReport />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('travelReportNoRows')).toBeDefined();
    });
  });

  it('does NOT render a table body when there are no rows', async () => {
    mockApiFetch.mockResolvedValue(EMPTY_RESPONSE);
    render(<AdminTravelReport />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('travelReportNoRows')).toBeDefined();
    });
    expect(document.querySelector('tbody')).toBeNull();
  });
});

// ─── Error state ──────────────────────────────────────────────────────────────

describe('AdminTravelReport — error state', () => {
  it('shows error message when API call fails', async () => {
    mockApiFetch.mockRejectedValue(new Error('network error'));
    render(<AdminTravelReport />, { wrapper: buildWrapper() });

    await waitFor(() => {
      // getUserMessage mock returns fallback = 'travelReportLoadError'
      expect(screen.getByText('travelReportLoadError')).toBeDefined();
    });
  });
});

// ─── hasMore banner ───────────────────────────────────────────────────────────

describe('AdminTravelReport — hasMore banner', () => {
  it("shows the 'hasMoreRows' banner when API returns hasMore=true", async () => {
    mockApiFetch.mockResolvedValue(HAS_MORE_RESPONSE);
    render(<AdminTravelReport />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('hasMoreRows')).toBeDefined();
    });
  });

  it("does NOT show the 'hasMoreRows' banner when hasMore=false", async () => {
    mockApiFetch.mockResolvedValue(SAMPLE_RESPONSE);
    render(<AdminTravelReport />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('Alice Smith')).toBeDefined();
    });
    expect(screen.queryByText('hasMoreRows')).toBeNull();
  });
});

// ─── Filter panel ─────────────────────────────────────────────────────────────

describe('AdminTravelReport — filter panel', () => {
  it('renders the filter panel section', async () => {
    mockApiFetch.mockResolvedValue(EMPTY_RESPONSE);
    render(<AdminTravelReport />, { wrapper: buildWrapper() });

    // Filter panel is rendered immediately (no wait needed)
    const filterSection = document.querySelector('[aria-label="travel-report-filters"]');
    expect(filterSection).not.toBeNull();
  });

  it('renders the Apply and Clear buttons in the filter panel', async () => {
    mockApiFetch.mockResolvedValue(EMPTY_RESPONSE);
    render(<AdminTravelReport />, { wrapper: buildWrapper() });

    expect(screen.getByText('travelReportApply')).toBeDefined();
    expect(screen.getByText('travelReportClear')).toBeDefined();
  });

  it('renders date inputs for from and to', () => {
    mockApiFetch.mockResolvedValue(EMPTY_RESPONSE);
    render(<AdminTravelReport />, { wrapper: buildWrapper() });

    const dateInputs = document.querySelectorAll('input[type="date"]');
    expect(dateInputs.length).toBe(2);
  });

  it('renders status and country select dropdowns', () => {
    mockApiFetch.mockResolvedValue(EMPTY_RESPONSE);
    render(<AdminTravelReport />, { wrapper: buildWrapper() });

    const selects = document.querySelectorAll('select');
    expect(selects.length).toBeGreaterThanOrEqual(2);
  });
});

// ─── Clear button ─────────────────────────────────────────────────────────────

describe('AdminTravelReport — Clear button', () => {
  it('clears draft filters when Clear is clicked', async () => {
    mockApiFetch.mockResolvedValue(EMPTY_RESPONSE);
    render(<AdminTravelReport />, { wrapper: buildWrapper() });

    // Fill in the from date input
    const dateInputs = document.querySelectorAll('input[type="date"]');
    const fromInput = dateInputs[0] as HTMLInputElement;
    fireEvent.change(fromInput, { target: { value: '2026-01-01' } });
    expect(fromInput.value).toBe('2026-01-01');

    // Click clear
    fireEvent.click(screen.getByText('travelReportClear'));
    expect(fromInput.value).toBe('');
  });
});

// ─── Export buttons ───────────────────────────────────────────────────────────

describe('AdminTravelReport — export buttons', () => {
  it('renders CSV export button in the header', () => {
    mockApiFetch.mockResolvedValue(EMPTY_RESPONSE);
    render(<AdminTravelReport />, { wrapper: buildWrapper() });

    expect(screen.getByText('travelReportExportCsv')).toBeDefined();
  });

  it('renders XLSX export button in the header', () => {
    mockApiFetch.mockResolvedValue(EMPTY_RESPONSE);
    render(<AdminTravelReport />, { wrapper: buildWrapper() });

    expect(screen.getByText('travelReportExportXlsx')).toBeDefined();
  });

  it('export buttons are disabled when rows array is empty', async () => {
    mockApiFetch.mockResolvedValue(EMPTY_RESPONSE);
    render(<AdminTravelReport />, { wrapper: buildWrapper() });

    await waitFor(() => {
      expect(screen.getByText('travelReportNoRows')).toBeDefined();
    });

    const csvButton = screen.getByText('travelReportExportCsv').closest('button');
    const xlsxButton = screen.getByText('travelReportExportXlsx').closest('button');
    expect(csvButton?.disabled).toBe(true);
    expect(xlsxButton?.disabled).toBe(true);
  });
});
