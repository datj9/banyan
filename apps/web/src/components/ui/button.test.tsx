import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { Button } from './button';

describe('Button', () => {
  it('renders children and defaults to type=button', () => {
    render(<Button>Save</Button>);
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button).toHaveAttribute('type', 'button');
  });

  it('applies the primary variant by default', () => {
    render(<Button>Primary</Button>);
    expect(screen.getByRole('button')).toHaveClass('bg-green-700');
  });

  it('applies the danger variant when requested', () => {
    render(<Button variant="danger">Delete</Button>);
    expect(screen.getByRole('button')).toHaveClass('bg-danger');
  });

  it('does not fire onClick when disabled', () => {
    const onClick = vi.fn();
    render(
      <Button disabled onClick={onClick}>
        Disabled
      </Button>,
    );
    fireEvent.click(screen.getByRole('button'));
    expect(onClick).not.toHaveBeenCalled();
  });

  it('carries a visible focus ring class for keyboard users', () => {
    render(<Button>Focusable</Button>);
    expect(screen.getByRole('button').className).toContain('focus-visible:ring-2');
  });

  it('merges custom className without dropping variant classes', () => {
    render(<Button className="mt-4">Spaced</Button>);
    const button = screen.getByRole('button');
    expect(button).toHaveClass('mt-4');
    expect(button).toHaveClass('bg-green-700');
  });
});
