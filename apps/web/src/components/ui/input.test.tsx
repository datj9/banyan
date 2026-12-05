import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { Input } from './input';

describe('Input', () => {
  it('marks aria-invalid and applies danger styles when invalid', () => {
    render(<Input invalid defaultValue="x" aria-label="amount" />);
    const input = screen.getByLabelText('amount');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input.className).toContain('border-danger-border');
  });

  it('uses neutral border and green focus ring when valid', () => {
    render(<Input aria-label="name" />);
    const input = screen.getByLabelText('name');
    expect(input).not.toHaveAttribute('aria-invalid');
    expect(input.className).toContain('focus:ring-green-600');
  });
});
