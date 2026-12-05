/**
 * Tests for the DashboardFilters component (HR-13).
 *
 * Covers:
 *   - Renders time window buttons (week, month, year)
 *   - Active window button is visually distinct (has 'bg-green-600' class)
 *   - Clicking a different time window calls onChange with updated filter state
 *   - Country dropdown renders with 'All' option plus provided countries
 *   - Selecting a country calls onChange with updated country filter
 *   - Cost center dropdown renders with 'All' option plus provided cost centers
 *   - Selecting a cost center calls onChange with updated costCenter filter
 *   - Empty countries/costCenters arrays only show the 'All' option
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import { DashboardFilters, EMPTY_DASH_FILTER } from '@/screens/shared/dashboard-filters';
import type { DashboardFilterState } from '@/screens/shared/dashboard-filters';

const mockT = (key: string) => key;

// ─── Default render ───────────────────────────────────────────────────────────

describe('DashboardFilters — render', () => {
  it('renders time window buttons for week, month, and year', () => {
    render(
      <DashboardFilters
        filters={EMPTY_DASH_FILTER}
        onChange={vi.fn()}
        countries={[]}
        costCenters={[]}
        t={mockT}
      />,
    );
    expect(screen.getByText('dashFilterWindowWeek')).toBeDefined();
    expect(screen.getByText('dashFilterWindowMonth')).toBeDefined();
    expect(screen.getByText('dashFilterWindowYear')).toBeDefined();
  });

  it("renders the time-window label from t('dashFilterTimeWindow')", () => {
    render(
      <DashboardFilters
        filters={EMPTY_DASH_FILTER}
        onChange={vi.fn()}
        countries={[]}
        costCenters={[]}
        t={mockT}
      />,
    );
    expect(screen.getByText('dashFilterTimeWindow')).toBeDefined();
  });

  it("renders country label from t('dashFilterCountry')", () => {
    render(
      <DashboardFilters
        filters={EMPTY_DASH_FILTER}
        onChange={vi.fn()}
        countries={[]}
        costCenters={[]}
        t={mockT}
      />,
    );
    expect(screen.getByText('dashFilterCountry')).toBeDefined();
  });

  it("renders cost center label from t('dashFilterCostCenter')", () => {
    render(
      <DashboardFilters
        filters={EMPTY_DASH_FILTER}
        onChange={vi.fn()}
        countries={[]}
        costCenters={[]}
        t={mockT}
      />,
    );
    expect(screen.getByText('dashFilterCostCenter')).toBeDefined();
  });
});

// ─── Active time window styling ───────────────────────────────────────────────

describe('DashboardFilters — active time window', () => {
  it("'month' button has bg-green-600 class when window=month (default)", () => {
    render(
      <DashboardFilters
        filters={EMPTY_DASH_FILTER}
        onChange={vi.fn()}
        countries={[]}
        costCenters={[]}
        t={mockT}
      />,
    );
    const monthButton = screen.getByText('dashFilterWindowMonth');
    expect(monthButton.className).toContain('bg-green-600');
  });

  it("'week' button does NOT have bg-green-600 when window=month", () => {
    render(
      <DashboardFilters
        filters={EMPTY_DASH_FILTER}
        onChange={vi.fn()}
        countries={[]}
        costCenters={[]}
        t={mockT}
      />,
    );
    const weekButton = screen.getByText('dashFilterWindowWeek');
    expect(weekButton.className).not.toContain('bg-green-600');
  });

  it("'year' button has bg-green-600 class when window=year", () => {
    const yearFilter: DashboardFilterState = { ...EMPTY_DASH_FILTER, window: 'year' };
    render(
      <DashboardFilters
        filters={yearFilter}
        onChange={vi.fn()}
        countries={[]}
        costCenters={[]}
        t={mockT}
      />,
    );
    const yearButton = screen.getByText('dashFilterWindowYear');
    expect(yearButton.className).toContain('bg-green-600');
  });
});

// ─── Time window click ────────────────────────────────────────────────────────

describe('DashboardFilters — time window onChange', () => {
  it("clicking 'week' calls onChange with window='week'", () => {
    const onChange = vi.fn();
    render(
      <DashboardFilters
        filters={EMPTY_DASH_FILTER}
        onChange={onChange}
        countries={[]}
        costCenters={[]}
        t={mockT}
      />,
    );
    fireEvent.click(screen.getByText('dashFilterWindowWeek'));
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ window: 'week' }));
  });

  it("clicking 'year' calls onChange with window='year'", () => {
    const onChange = vi.fn();
    render(
      <DashboardFilters
        filters={EMPTY_DASH_FILTER}
        onChange={onChange}
        countries={[]}
        costCenters={[]}
        t={mockT}
      />,
    );
    fireEvent.click(screen.getByText('dashFilterWindowYear'));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ window: 'year' }));
  });

  it('preserves country and costCenter when changing time window', () => {
    const onChange = vi.fn();
    const initialFilter: DashboardFilterState = {
      window: 'month',
      country: 'ID',
      costCenter: 'Engineering',
    };
    render(
      <DashboardFilters
        filters={initialFilter}
        onChange={onChange}
        countries={['ID', 'VN']}
        costCenters={['Engineering']}
        t={mockT}
      />,
    );
    fireEvent.click(screen.getByText('dashFilterWindowWeek'));
    expect(onChange).toHaveBeenCalledWith({
      window: 'week',
      country: 'ID',
      costCenter: 'Engineering',
    });
  });
});

// ─── Country dropdown ─────────────────────────────────────────────────────────

describe('DashboardFilters — country dropdown', () => {
  it("renders 'dashFilterAll' option and provided country options", () => {
    render(
      <DashboardFilters
        filters={EMPTY_DASH_FILTER}
        onChange={vi.fn()}
        countries={['ID', 'VN']}
        costCenters={[]}
        t={mockT}
      />,
    );
    const countrySelect = document.querySelector('select') as HTMLSelectElement;
    const options = Array.from(countrySelect.options).map((o) => o.value);
    expect(options).toContain(''); // 'All' option (value='')
    expect(options).toContain('ID');
    expect(options).toContain('VN');
  });

  it('shows only the All option when countries array is empty', () => {
    render(
      <DashboardFilters
        filters={EMPTY_DASH_FILTER}
        onChange={vi.fn()}
        countries={[]}
        costCenters={[]}
        t={mockT}
      />,
    );
    const selects = document.querySelectorAll('select');
    const countrySelect = selects[0] as HTMLSelectElement;
    expect(countrySelect.options).toHaveLength(1);
  });

  it('calls onChange with updated country when a country is selected', () => {
    const onChange = vi.fn();
    render(
      <DashboardFilters
        filters={EMPTY_DASH_FILTER}
        onChange={onChange}
        countries={['ID', 'VN']}
        costCenters={[]}
        t={mockT}
      />,
    );
    const selects = document.querySelectorAll('select');
    const countrySelect = selects[0] as HTMLSelectElement;
    fireEvent.change(countrySelect, { target: { value: 'VN' } });
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ country: 'VN' }));
  });
});

// ─── Cost center dropdown ─────────────────────────────────────────────────────

describe('DashboardFilters — cost center dropdown', () => {
  it('renders provided cost center options', () => {
    render(
      <DashboardFilters
        filters={EMPTY_DASH_FILTER}
        onChange={vi.fn()}
        countries={[]}
        costCenters={['Engineering', 'Sales']}
        t={mockT}
      />,
    );
    const selects = document.querySelectorAll('select');
    const ccSelect = selects[1] as HTMLSelectElement;
    const options = Array.from(ccSelect.options).map((o) => o.value);
    expect(options).toContain('Engineering');
    expect(options).toContain('Sales');
  });

  it('shows only the All option when costCenters array is empty', () => {
    render(
      <DashboardFilters
        filters={EMPTY_DASH_FILTER}
        onChange={vi.fn()}
        countries={[]}
        costCenters={[]}
        t={mockT}
      />,
    );
    const selects = document.querySelectorAll('select');
    const ccSelect = selects[1] as HTMLSelectElement;
    expect(ccSelect.options).toHaveLength(1);
  });

  it('calls onChange with updated costCenter when a cost center is selected', () => {
    const onChange = vi.fn();
    render(
      <DashboardFilters
        filters={EMPTY_DASH_FILTER}
        onChange={onChange}
        countries={[]}
        costCenters={['Engineering', 'Sales']}
        t={mockT}
      />,
    );
    const selects = document.querySelectorAll('select');
    const ccSelect = selects[1] as HTMLSelectElement;
    fireEvent.change(ccSelect, { target: { value: 'Engineering' } });
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ costCenter: 'Engineering' }));
  });

  it('preserves window and country when changing cost center', () => {
    const onChange = vi.fn();
    const initialFilter: DashboardFilterState = {
      window: 'year',
      country: 'ID',
      costCenter: '',
    };
    render(
      <DashboardFilters
        filters={initialFilter}
        onChange={onChange}
        countries={['ID']}
        costCenters={['Engineering', 'Sales']}
        t={mockT}
      />,
    );
    const selects = document.querySelectorAll('select');
    const ccSelect = selects[1] as HTMLSelectElement;
    fireEvent.change(ccSelect, { target: { value: 'Sales' } });
    expect(onChange).toHaveBeenCalledWith({
      window: 'year',
      country: 'ID',
      costCenter: 'Sales',
    });
  });
});

// ─── EMPTY_DASH_FILTER default values ────────────────────────────────────────

describe('EMPTY_DASH_FILTER', () => {
  it("defaults window to 'month'", () => {
    expect(EMPTY_DASH_FILTER.window).toBe('month');
  });

  it('defaults country to empty string (All)', () => {
    expect(EMPTY_DASH_FILTER.country).toBe('');
  });

  it('defaults costCenter to empty string (All)', () => {
    expect(EMPTY_DASH_FILTER.costCenter).toBe('');
  });
});
