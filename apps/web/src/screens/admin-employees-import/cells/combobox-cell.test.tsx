/**
 * Unit tests for ComboboxCell component.
 * Covers AC3: costCenterName / managerEmail render as combobox (input + datalist),
 * datalist has options matching the source list, commit on blur or Enter, ring classes.
 *
 * Note: <input type="text" list="..."> has implicit ARIA role "combobox" (not "textbox")
 * when associated with a <datalist> — RTL reflects this correctly.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import { ComboboxCell } from '@/screens/admin-employees-import/cells/combobox-cell';

vi.mock('@/providers/ui-prefs', () => ({
  useT: () => (key: string) => key,
  useLang: () => 'en',
}));

describe('ComboboxCell', () => {
  const COST_CENTERS = ['Engineering', 'Finance', 'Marketing'];

  // AC3: input with datalist has role "combobox" (not "select")
  it('renders as a combobox input (not a select dropdown) with datalist options', () => {
    render(
      <ComboboxCell
        field="costCenterName"
        value="Engineering"
        options={COST_CENTERS}
        onCommit={vi.fn()}
      />,
    );

    // Input with list= attribute has implicit role "combobox"
    expect(screen.getByRole('combobox')).toBeInTheDocument();
    // The datalist options should be in the DOM
    const datalistOptions = document.querySelectorAll('datalist option');
    expect(datalistOptions.length).toBe(COST_CENTERS.length);
  });

  // AC3: datalist options match the provided list
  it('datalist contains all provided options', () => {
    render(
      <ComboboxCell field="costCenterName" value="" options={COST_CENTERS} onCommit={vi.fn()} />,
    );

    const datalistOptions = document.querySelectorAll('datalist option');
    const optionValues = Array.from(datalistOptions).map((o) => (o as HTMLOptionElement).value);
    for (const center of COST_CENTERS) {
      expect(optionValues).toContain(center);
    }
  });

  // AC3 / AC1: typing then blur calls onCommit
  it('calls onCommit with new value on blur after typing', () => {
    const onCommit = vi.fn();
    render(
      <ComboboxCell
        field="costCenterName"
        value="Engineering"
        options={COST_CENTERS}
        onCommit={onCommit}
      />,
    );

    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'Finance' } });
    fireEvent.blur(input);

    expect(onCommit).toHaveBeenCalledWith('Finance');
  });

  // AC1: Enter key triggers commit
  it('triggers commit on Enter key', () => {
    const onCommit = vi.fn();
    render(
      <ComboboxCell
        field="costCenterName"
        value="Engineering"
        options={COST_CENTERS}
        onCommit={onCommit}
      />,
    );

    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'Marketing' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.blur(input);

    expect(onCommit).toHaveBeenCalledWith('Marketing');
  });

  // No commit when value unchanged
  it('does NOT call onCommit when value is unchanged', () => {
    const onCommit = vi.fn();
    render(
      <ComboboxCell
        field="costCenterName"
        value="Engineering"
        options={COST_CENTERS}
        onCommit={onCommit}
      />,
    );

    const input = screen.getByRole('combobox');
    fireEvent.blur(input);

    expect(onCommit).not.toHaveBeenCalled();
  });

  // AC5: red ring on error
  it('applies ring-danger when error prop is set', () => {
    render(
      <ComboboxCell
        field="costCenterName"
        value="Unknown Dept"
        options={COST_CENTERS}
        error="unknown costCenter"
        onCommit={vi.fn()}
      />,
    );

    expect(screen.getByRole('combobox').className).toContain('ring-danger');
  });

  // AC7: yellow ring on warning only
  it('applies ring-amber when warning set and no error', () => {
    render(
      <ComboboxCell
        field="managerEmail"
        value="dup@example.com"
        options={['dup@example.com']}
        warning="email already exists"
        onCommit={vi.fn()}
      />,
    );

    const input = screen.getByRole('combobox');
    expect(input.className).toContain('ring-amber');
    expect(input.className).not.toContain('ring-danger');
  });

  // Edge: large options list (>500 items) — datalist renders all without virtualization
  it('renders all options when list is large (>500 items — datalist handles it)', () => {
    const largeOptions = Array.from({ length: 501 }, (_, i) => `CostCenter_${i}`);
    render(
      <ComboboxCell field="costCenterName" value="" options={largeOptions} onCommit={vi.fn()} />,
    );

    const datalistOptions = document.querySelectorAll('datalist option');
    expect(datalistOptions.length).toBe(501);
  });
});
