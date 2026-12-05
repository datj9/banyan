export const SUPPORTED_CURRENCIES = ['IDR', 'VND', 'USD', 'SGD', 'EUR', 'JPY'] as const;

export type Currency = (typeof SUPPORTED_CURRENCIES)[number] | string;

// Currencies that are conventionally written without a decimal part.
const ZERO_DECIMAL: ReadonlySet<string> = new Set(['IDR', 'VND', 'JPY', 'KRW']);

/** Conventional decimal-place count for a given ISO 4217 currency. */
export function currencyDecimalPlaces(currency: string): number {
  return ZERO_DECIMAL.has(currency) ? 0 : 2;
}

// Map currency to its primary locale for correct thousand/decimal separators.
// IDR → 1.234.567  VND → 1.234.567  JPY → 1,234,567  USD → 1,234,567.89
const CURRENCY_LOCALE: Record<string, string> = {
  IDR: 'id-ID',
  VND: 'vi-VN',
  SGD: 'en-SG',
  EUR: 'de-DE',
  JPY: 'ja-JP',
  KRW: 'ko-KR',
  USD: 'en-US',
};

/**
 * Format an amount in a given ISO 4217 currency code.
 * Uses the currency's primary locale for thousand/decimal separators.
 * Falls back gracefully for unknown codes.
 */
export function formatAmount(amount: number, currency: string = 'IDR'): string {
  const fractionDigits = ZERO_DECIMAL.has(currency) ? 0 : 2;
  const locale = CURRENCY_LOCALE[currency] ?? 'en-US';
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    }).format(amount);
  } catch {
    // Unknown currency code — render as plain number with a code suffix.
    return `${amount.toLocaleString(locale)} ${currency}`;
  }
}
