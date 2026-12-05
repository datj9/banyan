/**
 * Unit tests for CurrencyAmountInput shared component.
 *
 * Covers:
 * - Renders dropdown with provided currencies
 * - Calls onCurrencyChange when currency select changes
 * - Sanitises the amount input according to `decimalPlaces`:
 *   - 0 → digits only (IDR/VND behaviour)
 *   - 2 → digits with optional single `.` and up to 2 trailing digits (USD)
 * - Surfaces error text when error prop is present
 * - ariaLabel forwarded to the outer div
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import { CurrencyAmountInput } from '@/components/currency-amount-input';

const TEST_CURRENCIES = ['IDR', 'USD', 'VND'] as const;

function renderInput(props: Partial<React.ComponentProps<typeof CurrencyAmountInput>> = {}) {
  const onAmountChange = vi.fn();
  const onCurrencyChange = vi.fn();

  const result = render(
    <CurrencyAmountInput
      amount={props.amount ?? ''}
      currency={props.currency ?? 'IDR'}
      currencies={props.currencies ?? TEST_CURRENCIES}
      decimalPlaces={props.decimalPlaces}
      onAmountChange={props.onAmountChange ?? onAmountChange}
      onCurrencyChange={props.onCurrencyChange ?? onCurrencyChange}
      error={props.error}
      ariaLabel={props.ariaLabel}
    />,
  );

  // The component has exactly one <input>; selector by tag is robust to the
  // inputmode swap between 'numeric' and 'decimal'.
  const amountInput = result.container.querySelector('input') as HTMLInputElement;
  return { ...result, onAmountChange, onCurrencyChange, amountInput };
}

// ─── Rendering ────────────────────────────────────────────────────────────────

describe('CurrencyAmountInput — rendering', () => {
  it('renders all provided currencies as select options', () => {
    renderInput({ currencies: ['IDR', 'USD', 'VND'] });
    const select = screen.getByRole('combobox', { name: 'currency' }) as HTMLSelectElement;
    const options = Array.from(select.options).map((o) => o.value);
    expect(options).toEqual(['IDR', 'USD', 'VND']);
  });

  it('renders only the currencies passed — no extras', () => {
    renderInput({ currencies: ['IDR', 'USD'] });
    const select = screen.getByRole('combobox', { name: 'currency' }) as HTMLSelectElement;
    const options = Array.from(select.options).map((o) => o.value);
    expect(options).toHaveLength(2);
    expect(options).not.toContain('VND');
  });

  it('reflects the controlled currency value in the select', () => {
    renderInput({ currency: 'USD' });
    const select = screen.getByRole('combobox', { name: 'currency' }) as HTMLSelectElement;
    expect(select.value).toBe('USD');
  });

  it('reflects the controlled amount value in the input', () => {
    const { amountInput } = renderInput({ amount: '50000' });
    expect(amountInput.value).toBe('50000');
  });

  it('placeholder is "0" when decimalPlaces=0 (IDR/VND)', () => {
    const { amountInput } = renderInput({ amount: '', decimalPlaces: 0 });
    expect(amountInput.placeholder).toBe('0');
    expect(amountInput.inputMode).toBe('numeric');
  });

  it('placeholder is "0.00" and inputmode is decimal by default (USD)', () => {
    const { amountInput } = renderInput({ amount: '' });
    expect(amountInput.placeholder).toBe('0.00');
    expect(amountInput.inputMode).toBe('decimal');
  });
});

// ─── onCurrencyChange ─────────────────────────────────────────────────────────

describe('CurrencyAmountInput — onCurrencyChange', () => {
  it('calls onCurrencyChange with the new currency code when select changes', () => {
    const { onCurrencyChange } = renderInput({ currency: 'IDR' });
    const select = screen.getByRole('combobox', { name: 'currency' });
    fireEvent.change(select, { target: { value: 'USD' } });
    expect(onCurrencyChange).toHaveBeenCalledWith('USD');
    expect(onCurrencyChange).toHaveBeenCalledTimes(1);
  });

  it('calls onCurrencyChange with VND when user selects VND', () => {
    const { onCurrencyChange } = renderInput({ currency: 'IDR' });
    const select = screen.getByRole('combobox', { name: 'currency' });
    fireEvent.change(select, { target: { value: 'VND' } });
    expect(onCurrencyChange).toHaveBeenCalledWith('VND');
  });
});

// ─── onAmountChange — sanitisation, decimalPlaces=0 (IDR/VND) ────────────────

describe('CurrencyAmountInput — onAmountChange with decimalPlaces=0', () => {
  it('passes digits through', () => {
    const { onAmountChange, amountInput } = renderInput({ decimalPlaces: 0 });
    fireEvent.change(amountInput, { target: { value: '12345' } });
    expect(onAmountChange).toHaveBeenCalledWith('12345');
  });

  it('strips alphabetic characters', () => {
    const { onAmountChange, amountInput } = renderInput({ decimalPlaces: 0 });
    fireEvent.change(amountInput, { target: { value: '1abc23' } });
    expect(onAmountChange).toHaveBeenCalledWith('123');
  });

  it('strips currency symbols and commas', () => {
    const { onAmountChange, amountInput } = renderInput({ decimalPlaces: 0 });
    fireEvent.change(amountInput, { target: { value: '$50,000' } });
    expect(onAmountChange).toHaveBeenCalledWith('50000');
  });

  it('strips decimal points (IDR has no cents)', () => {
    const { onAmountChange, amountInput } = renderInput({ decimalPlaces: 0 });
    fireEvent.change(amountInput, { target: { value: '123.45' } });
    expect(onAmountChange).toHaveBeenCalledWith('12345');
  });

  it('passes through empty string', () => {
    const { onAmountChange, amountInput } = renderInput({ decimalPlaces: 0 });
    fireEvent.change(amountInput, { target: { value: 'abc' } });
    expect(onAmountChange).toHaveBeenCalledWith('');
  });
});

// ─── onAmountChange — sanitisation, decimalPlaces=2 (USD) ────────────────────

describe('CurrencyAmountInput — onAmountChange with decimalPlaces=2 (Bug A regression)', () => {
  it('allows a single decimal point with two trailing digits: "193.85"', () => {
    // The smoking gun: the old input stripped the dot in $193.85 to produce
    // "19385", a 100× overshoot once the FX rate ran. New behaviour preserves
    // the dot and the 2 cents digits.
    const { onAmountChange, amountInput } = renderInput({ decimalPlaces: 2 });
    fireEvent.change(amountInput, { target: { value: '193.85' } });
    expect(onAmountChange).toHaveBeenCalledWith('193.85');
  });

  it('truncates a third decimal digit', () => {
    const { onAmountChange, amountInput } = renderInput({ decimalPlaces: 2 });
    fireEvent.change(amountInput, { target: { value: '193.857' } });
    expect(onAmountChange).toHaveBeenCalledWith('193.85');
  });

  it('allows a trailing dot (mid-typing)', () => {
    const { onAmountChange, amountInput } = renderInput({ decimalPlaces: 2 });
    fireEvent.change(amountInput, { target: { value: '193.' } });
    expect(onAmountChange).toHaveBeenCalledWith('193.');
  });

  it('keeps only the first dot when multiple are typed', () => {
    const { onAmountChange, amountInput } = renderInput({ decimalPlaces: 2 });
    fireEvent.change(amountInput, { target: { value: '1.9.3.85' } });
    expect(onAmountChange).toHaveBeenCalledWith('1.93');
  });

  it('strips currency symbols but preserves the decimal', () => {
    const { onAmountChange, amountInput } = renderInput({ decimalPlaces: 2 });
    fireEvent.change(amountInput, { target: { value: '$50.99' } });
    expect(onAmountChange).toHaveBeenCalledWith('50.99');
  });

  it('allows whole numbers without a dot', () => {
    const { onAmountChange, amountInput } = renderInput({ decimalPlaces: 2 });
    fireEvent.change(amountInput, { target: { value: '500' } });
    expect(onAmountChange).toHaveBeenCalledWith('500');
  });
});

// ─── Error text ───────────────────────────────────────────────────────────────

describe('CurrencyAmountInput — error prop', () => {
  it('renders error text when error string is provided', () => {
    renderInput({ error: 'No FX rate for this date' });
    expect(screen.getByText('No FX rate for this date')).toBeDefined();
  });

  it('does not render error element when error is null', () => {
    renderInput({ error: null });
    expect(screen.queryByText(/error/i)).toBeNull();
  });

  it('does not render error element when error is undefined', () => {
    renderInput({ error: undefined });
    expect(screen.queryByRole('paragraph')).toBeNull();
  });

  it('error paragraph has role implied by <p> element', () => {
    renderInput({ error: 'Currency not supported' });
    const errorElement = screen.getByText('Currency not supported');
    expect(errorElement.tagName.toLowerCase()).toBe('p');
  });
});

// ─── ariaLabel ────────────────────────────────────────────────────────────────

describe('CurrencyAmountInput — ariaLabel', () => {
  it('sets aria-label on the outer div when ariaLabel is provided', () => {
    renderInput({ ariaLabel: 'Original amount input' });
    const container = document.querySelector('[aria-label="Original amount input"]');
    expect(container).not.toBeNull();
  });
});
