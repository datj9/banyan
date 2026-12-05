/**
 * Unit tests for EnumSelectCell component.
 * Covers AC2: enum fields (jobGrade, employmentStatus, countryCode) render as
 * <select> (combobox role), options match allowed list, ring classes correct.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import { EnumSelectCell } from '@/screens/admin-employees-import/cells/enum-select-cell';

vi.mock('@/providers/ui-prefs', () => ({
  useT: () => (key: string) => key,
  useLang: () => 'en',
}));

describe('EnumSelectCell', () => {
  const OPTIONS = ['manager', 'associate', 'executive'];

  // AC2: renders as <select> (combobox role in accessibility tree)
  it('renders as a combobox (select element) not a text input', () => {
    render(
      <EnumSelectCell field="jobGrade" value="manager" options={OPTIONS} onCommit={vi.fn()} />,
    );

    expect(screen.getByRole('combobox')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  // AC2: options match the allowed list
  it('renders options matching the provided allowed values list', () => {
    render(
      <EnumSelectCell field="jobGrade" value="manager" options={OPTIONS} onCommit={vi.fn()} />,
    );

    for (const opt of OPTIONS) {
      expect(screen.getByRole('option', { name: opt })).toBeInTheDocument();
    }
  });

  // AC2: includes a leading "none" option so user can clear the cell
  it('includes a leading none option for clearing the cell', () => {
    render(<EnumSelectCell field="jobGrade" value="" options={OPTIONS} onCommit={vi.fn()} />);

    // The none option uses i18n key 'importBatchSelectNone' (mocked as the key itself)
    const noneOption = screen.getByRole('option', { name: 'importBatchSelectNone' });
    expect(noneOption).toBeInTheDocument();
  });

  // AC2: calls onCommit when selection changes
  it('calls onCommit immediately when selection changes (no blur needed)', () => {
    const onCommit = vi.fn();
    render(
      <EnumSelectCell field="jobGrade" value="manager" options={OPTIONS} onCommit={onCommit} />,
    );

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'executive' } });
    expect(onCommit).toHaveBeenCalledWith('executive');
  });

  // AC5: red ring on error
  it('applies ring-danger when error is set', () => {
    render(
      <EnumSelectCell
        field="jobGrade"
        value="bad_grade"
        options={OPTIONS}
        error="unknown jobGrade"
        onCommit={vi.fn()}
      />,
    );

    expect(screen.getByRole('combobox').className).toContain('ring-danger');
  });

  // AC7: yellow ring on warning
  it('applies ring-amber when warning is set and no error', () => {
    render(
      <EnumSelectCell
        field="jobGrade"
        value="manager"
        options={OPTIONS}
        warning="will be skipped"
        onCommit={vi.fn()}
      />,
    );

    const select = screen.getByRole('combobox');
    expect(select.className).toContain('ring-amber');
    expect(select.className).not.toContain('ring-danger');
  });

  // Edge: empty options list renders only the none option
  it('renders only the none option when options list is empty', () => {
    render(<EnumSelectCell field="jobGrade" value="" options={[]} onCommit={vi.fn()} />);

    const allOptions = screen.getAllByRole('option');
    expect(allOptions).toHaveLength(1); // only "none"
  });
});
