import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { Card } from './card';
import { Badge } from './badge';
import { Select } from './select';
import { Textarea } from './textarea';
import { EmptyState } from './empty-state';
import { Skeleton } from './skeleton';
import { Inbox } from 'lucide-react';

describe('Card', () => {
  it('applies the surface variant + md padding by default', () => {
    render(<Card data-testid="card">body</Card>);
    const card = screen.getByTestId('card');
    expect(card).toHaveClass('border-neutral-200', 'bg-white', 'p-4');
  });

  it('honours variant and padding props', () => {
    render(
      <Card data-testid="card" variant="tinted" padding="lg">
        body
      </Card>,
    );
    const card = screen.getByTestId('card');
    expect(card).toHaveClass('bg-green-50/40', 'p-5');
  });
});

describe('Badge', () => {
  it('maps tone to the matching token classes', () => {
    render(<Badge tone="danger">overdue</Badge>);
    expect(screen.getByText('overdue')).toHaveClass('bg-danger-bg', 'text-danger');
  });

  it('defaults to the neutral tone', () => {
    render(<Badge>draft</Badge>);
    expect(screen.getByText('draft')).toHaveClass('text-neutral-600');
  });
});

describe('Select', () => {
  it('wires aria-invalid + danger border when invalid', () => {
    render(
      <Select invalid aria-label="cost">
        <option value="a">A</option>
      </Select>,
    );
    const select = screen.getByLabelText('cost');
    expect(select).toHaveAttribute('aria-invalid', 'true');
    expect(select.className).toContain('border-danger-border');
  });

  it('renders a chevron background and reserves right padding', () => {
    render(
      <Select aria-label="grade">
        <option value="a">A</option>
      </Select>,
    );
    expect(screen.getByLabelText('grade')).toHaveClass('appearance-none', 'pe-9');
  });
});

describe('Textarea', () => {
  it('wires aria-invalid when invalid', () => {
    render(<Textarea invalid aria-label="notes" />);
    const textarea = screen.getByLabelText('notes');
    expect(textarea).toHaveAttribute('aria-invalid', 'true');
    expect(textarea.className).toContain('border-danger-border');
  });
});

describe('EmptyState', () => {
  it('renders title, description, icon and an action slot', () => {
    render(
      <EmptyState
        icon={Inbox}
        title="No claims"
        description="Submit your first claim to see it here."
        action={<button>New claim</button>}
      />,
    );
    expect(screen.getByText('No claims')).toBeInTheDocument();
    expect(screen.getByText('Submit your first claim to see it here.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New claim' })).toBeInTheDocument();
  });

  it('omits description and action when not provided', () => {
    render(<EmptyState title="Empty" />);
    expect(screen.getByText('Empty')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('Skeleton', () => {
  it('is aria-hidden and animates', () => {
    render(<Skeleton data-testid="sk" className="h-4 w-10" />);
    const skeleton = screen.getByTestId('sk');
    expect(skeleton).toHaveAttribute('aria-hidden', 'true');
    expect(skeleton).toHaveClass('animate-pulse');
  });
});
