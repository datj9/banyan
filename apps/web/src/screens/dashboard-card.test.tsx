/**
 * Tests for the DashboardCard component (HR-13).
 *
 * Covers:
 *   - Renders title and optional subtitle
 *   - Loading state: shows spinner, hides children
 *   - Error state: shows getUserMessage result, hides children, hides spinner
 *   - Success state: shows children, hides spinner and error
 *   - Export menu: renders when exportMenu prop is provided
 *   - Export menu: does NOT render when exportMenu prop is absent
 *   - Export menu: clicking "⋯" opens the dropdown
 *   - Export menu: "View full report" link only appears when fullReportPath is set
 *   - Export menu: closes on second click of the "⋯" button (toggle)
 *   - Export error: surfaces error banner when export fetch fails (H6)
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { DashboardCard } from '@/screens/shared/dashboard-card';

// ─── Module mocks ─────────────────────────────────────────────────────────────

vi.mock('@/lib/api', () => ({
  getAccessToken: vi.fn(() => null),
}));

vi.mock('@/lib/errors', () => ({
  getUserMessage: (_e: unknown, _t: unknown, fallback?: string) => fallback ?? 'unexpectedError',
}));

const mockT = (key: string) => key;

// ─── Loading state ────────────────────────────────────────────────────────────

describe('DashboardCard — loading state', () => {
  it('shows a spinner (animate-spin element) when isLoading=true', () => {
    render(
      <DashboardCard title="Test Card" isLoading={true} error={null} t={mockT}>
        <p>child content</p>
      </DashboardCard>,
    );
    const spinner = document.querySelector('.animate-spin');
    expect(spinner).not.toBeNull();
  });

  it('does NOT show children when isLoading=true', () => {
    render(
      <DashboardCard title="Test Card" isLoading={true} error={null} t={mockT}>
        <p>child content</p>
      </DashboardCard>,
    );
    expect(screen.queryByText('child content')).toBeNull();
  });

  it('does NOT show an error message when isLoading=true (even if error is set)', () => {
    render(
      <DashboardCard title="Test Card" isLoading={true} error={new Error('oops')} t={mockT}>
        <p>child content</p>
      </DashboardCard>,
    );
    // Error banner should be hidden while loading
    expect(screen.queryByText('unexpectedError')).toBeNull();
  });
});

// ─── Error state ──────────────────────────────────────────────────────────────

describe('DashboardCard — error state', () => {
  it('shows the error message via getUserMessage when error is set and not loading', () => {
    render(
      <DashboardCard
        title="Test Card"
        isLoading={false}
        error={new Error('network error')}
        t={mockT}
      >
        <p>child content</p>
      </DashboardCard>,
    );
    // getUserMessage mock returns fallback = 'unexpectedError'
    expect(screen.getByText('unexpectedError')).toBeDefined();
  });

  it('does NOT show children when error is set', () => {
    render(
      <DashboardCard title="Test Card" isLoading={false} error={new Error('fail')} t={mockT}>
        <p>child content</p>
      </DashboardCard>,
    );
    expect(screen.queryByText('child content')).toBeNull();
  });

  it('does NOT show the spinner when error is set and not loading', () => {
    render(
      <DashboardCard title="Test Card" isLoading={false} error={new Error('fail')} t={mockT}>
        <p>child content</p>
      </DashboardCard>,
    );
    expect(document.querySelector('.animate-spin')).toBeNull();
  });
});

// ─── Success state ────────────────────────────────────────────────────────────

describe('DashboardCard — success state', () => {
  it('shows children when isLoading=false and error=null', () => {
    render(
      <DashboardCard title="Test Card" isLoading={false} error={null} t={mockT}>
        <p>chart goes here</p>
      </DashboardCard>,
    );
    expect(screen.getByText('chart goes here')).toBeDefined();
  });

  it('does NOT show spinner in success state', () => {
    render(
      <DashboardCard title="Test Card" isLoading={false} error={null} t={mockT}>
        <p>child content</p>
      </DashboardCard>,
    );
    expect(document.querySelector('.animate-spin')).toBeNull();
  });

  it('does NOT show error message in success state', () => {
    render(
      <DashboardCard title="Test Card" isLoading={false} error={null} t={mockT}>
        <p>child content</p>
      </DashboardCard>,
    );
    expect(screen.queryByText('unexpectedError')).toBeNull();
  });
});

// ─── Title and subtitle ───────────────────────────────────────────────────────

describe('DashboardCard — title and subtitle', () => {
  it('renders the title text', () => {
    render(
      <DashboardCard title="Leave Requests" isLoading={false} error={null} t={mockT}>
        <span />
      </DashboardCard>,
    );
    expect(screen.getByText('Leave Requests')).toBeDefined();
  });

  it('renders the subtitle when provided', () => {
    render(
      <DashboardCard
        title="Leave Requests"
        subtitle="YTD overview"
        isLoading={false}
        error={null}
        t={mockT}
      >
        <span />
      </DashboardCard>,
    );
    expect(screen.getByText('YTD overview')).toBeDefined();
  });

  it('does NOT render a subtitle element when subtitle is not provided', () => {
    render(
      <DashboardCard title="Leave Requests" isLoading={false} error={null} t={mockT}>
        <span />
      </DashboardCard>,
    );
    expect(screen.queryByText('YTD overview')).toBeNull();
  });
});

// ─── Export menu presence ─────────────────────────────────────────────────────

describe('DashboardCard — export menu', () => {
  it('renders the export menu button when exportMenu prop is provided', () => {
    render(
      <DashboardCard
        title="Leave Card"
        isLoading={false}
        error={null}
        t={mockT}
        exportMenu={{
          csvUrl: '/admin/leave/dashboard/export.csv',
          xlsxUrl: '/admin/leave/dashboard/export.xlsx',
          t: mockT,
        }}
      >
        <span />
      </DashboardCard>,
    );
    const menuButton = screen.getByLabelText('dashExportMenu');
    expect(menuButton).toBeDefined();
  });

  it('does NOT render the export menu button when exportMenu is absent', () => {
    render(
      <DashboardCard title="Leave Card" isLoading={false} error={null} t={mockT}>
        <span />
      </DashboardCard>,
    );
    expect(screen.queryByLabelText('dashExportMenu')).toBeNull();
  });

  it('opens the export dropdown when the menu button is clicked', () => {
    render(
      <DashboardCard
        title="Leave Card"
        isLoading={false}
        error={null}
        t={mockT}
        exportMenu={{
          csvUrl: '/admin/leave/dashboard/export.csv',
          xlsxUrl: '/admin/leave/dashboard/export.xlsx',
          t: mockT,
        }}
      >
        <span />
      </DashboardCard>,
    );
    const menuButton = screen.getByLabelText('dashExportMenu');
    fireEvent.click(menuButton);
    expect(screen.getByText('dashExportCsv')).toBeDefined();
    expect(screen.getByText('dashExportXlsx')).toBeDefined();
  });

  it('shows "View full report" link when fullReportPath is provided', () => {
    render(
      <DashboardCard
        title="Leave Card"
        isLoading={false}
        error={null}
        t={mockT}
        exportMenu={{
          csvUrl: '/admin/leave/dashboard/export.csv',
          xlsxUrl: '/admin/leave/dashboard/export.xlsx',
          fullReportPath: '/admin/leave-report',
          t: mockT,
        }}
      >
        <span />
      </DashboardCard>,
    );
    fireEvent.click(screen.getByLabelText('dashExportMenu'));
    expect(screen.getByText('dashViewFullReport')).toBeDefined();
  });

  it('does NOT show "View full report" when fullReportPath is absent', () => {
    render(
      <DashboardCard
        title="Leave Card"
        isLoading={false}
        error={null}
        t={mockT}
        exportMenu={{
          csvUrl: '/admin/leave/dashboard/export.csv',
          xlsxUrl: '/admin/leave/dashboard/export.xlsx',
          t: mockT,
        }}
      >
        <span />
      </DashboardCard>,
    );
    fireEvent.click(screen.getByLabelText('dashExportMenu'));
    expect(screen.queryByText('dashViewFullReport')).toBeNull();
  });

  it('closes the export dropdown on second click (toggle)', () => {
    render(
      <DashboardCard
        title="Leave Card"
        isLoading={false}
        error={null}
        t={mockT}
        exportMenu={{
          csvUrl: '/admin/leave/dashboard/export.csv',
          xlsxUrl: '/admin/leave/dashboard/export.xlsx',
          t: mockT,
        }}
      >
        <span />
      </DashboardCard>,
    );
    const menuButton = screen.getByLabelText('dashExportMenu');
    fireEvent.click(menuButton); // open
    expect(screen.getByText('dashExportCsv')).toBeDefined();
    fireEvent.click(menuButton); // close
    expect(screen.queryByText('dashExportCsv')).toBeNull();
  });
});

// ─── Export error surfacing (H6) ─────────────────────────────────────────────

describe('DashboardCard — export error surfacing', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('shows an error banner when the export fetch returns a non-OK response', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 502,
    });

    render(
      <DashboardCard
        title="Leave Card"
        isLoading={false}
        error={null}
        t={mockT}
        exportMenu={{
          csvUrl: '/admin/leave/dashboard/export.csv',
          xlsxUrl: '/admin/leave/dashboard/export.xlsx',
          t: mockT,
        }}
      >
        <span />
      </DashboardCard>,
    );

    // Open the menu and click CSV download
    fireEvent.click(screen.getByLabelText('dashExportMenu'));
    fireEvent.click(screen.getByText('dashExportCsv'));

    // Wait for fetch rejection to propagate
    await waitFor(() => {
      const alert = screen.getByRole('alert');
      expect(alert).toBeDefined();
      // The error message contains the status code from the thrown Error
      expect(alert.textContent).toContain('502');
    });
  });

  it('shows an error banner when the export fetch rejects (network error)', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('Network error'));

    render(
      <DashboardCard
        title="Leave Card"
        isLoading={false}
        error={null}
        t={mockT}
        exportMenu={{
          csvUrl: '/admin/leave/dashboard/export.csv',
          xlsxUrl: '/admin/leave/dashboard/export.xlsx',
          t: mockT,
        }}
      >
        <span />
      </DashboardCard>,
    );

    fireEvent.click(screen.getByLabelText('dashExportMenu'));
    fireEvent.click(screen.getByText('dashExportCsv'));

    await waitFor(() => {
      const alert = screen.getByRole('alert');
      expect(alert).toBeDefined();
      expect(alert.textContent).toContain('Network error');
    });
  });
});
