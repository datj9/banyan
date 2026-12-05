/**
 * Shared currency + amount input (HR-23).
 *
 * Stateless — all state lives in the parent.
 *
 * Accepts at most one decimal point, with up to N trailing digits where N is
 * the selected currency's decimal places (0 for IDR/VND/JPY/KRW, 2 for USD
 * and most others). Stripping all non-digits — the previous behaviour —
 * silently dropped USD cents and caused a 100× overshoot once an FX rate was
 * applied (a user typing "193.85 USD" stored 19385).
 *
 * Props:
 *   amount         — controlled string value (digits, possibly with a `.`)
 *   currency       — selected ISO 4217 currency code
 *   currencies     — list of supported currency options to show in the dropdown
 *   decimalPlaces  — max decimals to allow in the input (0 for zero-decimal
 *                    currencies like IDR/VND, 2 for USD). Defaults to 2.
 *   onAmountChange — called with the sanitised string on change
 *   onCurrencyChange — called with the new currency code on change
 *   error          — optional error message shown below the input
 *   ariaLabel      — optional override for the outer div's aria-label
 */

interface CurrencyAmountInputProps {
  amount: string;
  currency: string;
  currencies: readonly string[];
  decimalPlaces?: number;
  onAmountChange: (value: string) => void;
  onCurrencyChange: (value: string) => void;
  error?: string | null;
  ariaLabel?: string;
}

function sanitizeAmount(raw: string, maxDecimals: number): string {
  // Strip everything except digits and dots, then enforce the rule that there
  // is at most one dot and at most `maxDecimals` digits after it. When
  // `maxDecimals === 0` (IDR/VND), we drop the dot entirely so the field
  // behaves like the previous integer-only input.
  const digitsAndDots = raw.replace(/[^0-9.]/g, '');
  if (maxDecimals <= 0) return digitsAndDots.replace(/\./g, '');

  const firstDot = digitsAndDots.indexOf('.');
  if (firstDot === -1) return digitsAndDots;

  const head = digitsAndDots.slice(0, firstDot);
  const tail = digitsAndDots.slice(firstDot + 1).replace(/\./g, ''); // drop any extra dots
  return `${head}.${tail.slice(0, maxDecimals)}`;
}

export function CurrencyAmountInput({
  amount,
  currency,
  currencies,
  decimalPlaces = 2,
  onAmountChange,
  onCurrencyChange,
  error,
  ariaLabel,
}: CurrencyAmountInputProps) {
  const errorId = error ? 'currency-amount-error' : undefined;

  return (
    <div>
      <div
        className="flex items-center gap-2 rounded-lg border border-neutral-200 bg-white px-3 py-2.5"
        aria-label={ariaLabel}
      >
        <select
          value={currency}
          onChange={(e) => onCurrencyChange(e.target.value)}
          className="border-0 bg-transparent text-sm font-semibold text-neutral-600 outline-none"
          aria-label="currency"
        >
          {currencies.map((currencyCode) => (
            <option key={currencyCode} value={currencyCode}>
              {currencyCode}
            </option>
          ))}
        </select>
        <input
          inputMode={decimalPlaces > 0 ? 'decimal' : 'numeric'}
          value={amount}
          onChange={(e) => onAmountChange(sanitizeAmount(e.target.value, decimalPlaces))}
          placeholder={decimalPlaces > 0 ? '0.00' : '0'}
          className="flex-1 border-0 bg-transparent text-lg font-semibold text-green-700 outline-none"
          aria-describedby={errorId}
        />
      </div>
      {error && (
        <p id={errorId} className="mt-1 text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
