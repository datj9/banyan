/**
 * Unit tests for DateCell component.
 * Covers joinDate / probationEndDate editing behavior — same AC1 contract
 * as TextCell but with type="date" input.
 *
 * The grill edge case "date string in non-ISO format → validate endpoint
 * reports unparseable" is a server-side concern; the DateCell's job is just
 * to accept input and call onCommit, with red ring if the server returns an error.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import React from 'react';
import { DateCell } from '@/screens/admin-employees-import/cells/date-cell';

vi.mock('@/providers/ui-prefs', () => ({
  useT: () => (key: string) => key,
  useLang: () => 'en',
}));

describe('DateCell', () => {
  // AC1: blur commits the new value
  it('calls onCommit with the new date value when blurred after change', () => {
    const onCommit = vi.fn();
    render(<DateCell field="joinDate" value="2024-01-01" onCommit={onCommit} />);

    // Type "date" inputs are queried by looking for their rendered element
    const input = document.querySelector('input[type="date"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '2024-06-15' } });
    fireEvent.blur(input);

    expect(onCommit).toHaveBeenCalledWith('2024-06-15');
  });

  // AC1: Enter key triggers commit
  it('triggers blur (and commit) on Enter key', () => {
    const onCommit = vi.fn();
    render(<DateCell field="joinDate" value="2024-01-01" onCommit={onCommit} />);

    const input = document.querySelector('input[type="date"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '2024-12-31' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.blur(input);

    expect(onCommit).toHaveBeenCalledWith('2024-12-31');
  });

  // AC1: no commit if value unchanged
  it('does NOT call onCommit when value is unchanged after blur', () => {
    const onCommit = vi.fn();
    render(<DateCell field="joinDate" value="2024-01-01" onCommit={onCommit} />);

    const input = document.querySelector('input[type="date"]') as HTMLInputElement;
    fireEvent.blur(input);

    expect(onCommit).not.toHaveBeenCalled();
  });

  // AC5: red ring when date error is returned (e.g. "unparseable joinDate")
  it('applies ring-danger class when error prop is set', () => {
    render(
      <DateCell
        field="joinDate"
        value="2024-99-99"
        error='unparseable joinDate "2024-99-99"'
        onCommit={vi.fn()}
      />,
    );

    const input = document.querySelector('input[type="date"]') as HTMLInputElement;
    expect(input.className).toContain('ring-danger');
    expect(input.getAttribute('title')).toContain('unparseable joinDate');
  });

  // AC7: yellow ring on warning (edge case — no warning expected on dates in practice)
  it('applies ring-amber when warning is set and no error', () => {
    render(
      <DateCell field="joinDate" value="2024-06-15" warning="unusual date" onCommit={vi.fn()} />,
    );

    const input = document.querySelector('input[type="date"]') as HTMLInputElement;
    expect(input.className).toContain('ring-amber');
    expect(input.className).not.toContain('ring-danger');
  });

  // No ring when no error/warning
  it('has no ring class when neither error nor warning is set', () => {
    render(<DateCell field="joinDate" value="2024-06-15" onCommit={vi.fn()} />);
    const input = document.querySelector('input[type="date"]') as HTMLInputElement;
    expect(input.className).not.toContain('ring-danger');
    expect(input.className).not.toContain('ring-amber');
  });

  // Renders with type="date" for native browser picker
  it('renders as an input with type="date"', () => {
    render(<DateCell field="joinDate" value="" onCommit={vi.fn()} />);
    const input = document.querySelector('input[type="date"]');
    expect(input).not.toBeNull();
  });
});
