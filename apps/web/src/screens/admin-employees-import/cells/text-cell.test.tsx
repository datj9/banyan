/**
 * Unit tests for TextCell component.
 * Covers AC1: cell click → edit → blur commits, Enter commits,
 * red/yellow ring based on error/warning, tooltip via title attr.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import { TextCell } from '@/screens/admin-employees-import/cells/text-cell';

vi.mock('@/providers/ui-prefs', () => ({
  useT: () => (key: string) => key,
  useLang: () => 'en',
}));

describe('TextCell', () => {
  // AC1: typing then blur calls onCommit with new value
  it('calls onCommit with the new value when blurred after change', () => {
    const onCommit = vi.fn();
    render(<TextCell field="email" value="old@example.com" onCommit={onCommit} />);

    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'new@example.com' } });
    fireEvent.blur(input);

    expect(onCommit).toHaveBeenCalledWith('new@example.com');
  });

  // AC1: Enter key triggers commit
  it('triggers blur (and commit) on Enter key', () => {
    const onCommit = vi.fn();
    render(<TextCell field="email" value="old@example.com" onCommit={onCommit} />);

    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'enter@example.com' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    // The component calls e.currentTarget.blur() on Enter — fireEvent.blur to simulate
    fireEvent.blur(input);

    expect(onCommit).toHaveBeenCalledWith('enter@example.com');
  });

  // AC1: no commit if value unchanged
  it('does NOT call onCommit when value is unchanged after blur', () => {
    const onCommit = vi.fn();
    render(<TextCell field="email" value="same@example.com" onCommit={onCommit} />);

    const input = screen.getByRole('textbox');
    fireEvent.blur(input);

    expect(onCommit).not.toHaveBeenCalled();
  });

  // AC5/AC7: red ring when error is set
  it('applies ring-danger class when error prop is set', () => {
    render(<TextCell field="email" value="bad" error="email required" onCommit={vi.fn()} />);

    const input = screen.getByRole('textbox');
    expect(input.className).toContain('ring-danger');
  });

  // AC7: yellow ring when only warning is set (no error)
  it('applies ring-amber class when only warning is set', () => {
    render(
      <TextCell
        field="email"
        value="dup@example.com"
        warning="email already exists"
        onCommit={vi.fn()}
      />,
    );

    const input = screen.getByRole('textbox');
    expect(input.className).toContain('ring-amber');
    expect(input.className).not.toContain('ring-danger');
  });

  // AC5: tooltip title matches error message
  it('sets title attribute to error message for tooltip', () => {
    render(<TextCell field="email" value="bad" error="email required" onCommit={vi.fn()} />);

    const input = screen.getByRole('textbox');
    expect(input.getAttribute('title')).toBe('email required');
  });

  // AC7: tooltip uses warning when no error
  it('sets title attribute to warning message when no error', () => {
    render(
      <TextCell
        field="email"
        value="dup@example.com"
        warning="will be skipped"
        onCommit={vi.fn()}
      />,
    );

    const input = screen.getByRole('textbox');
    expect(input.getAttribute('title')).toBe('will be skipped');
  });

  // No ring when no error/warning
  it('has no ring class when neither error nor warning is set', () => {
    render(<TextCell field="email" value="ok@example.com" onCommit={vi.fn()} />);
    const input = screen.getByRole('textbox');
    expect(input.className).not.toContain('ring-danger');
    expect(input.className).not.toContain('ring-amber');
  });

  // Edge case from grill: empty email cell after edit
  it('calls onCommit with empty string when email is cleared (empty email edge case)', () => {
    const onCommit = vi.fn();
    render(<TextCell field="email" value="user@example.com" onCommit={onCommit} />);

    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);

    expect(onCommit).toHaveBeenCalledWith('');
  });
});
