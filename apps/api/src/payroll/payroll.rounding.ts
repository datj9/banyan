// Statutory rounding for payroll amounts. No decimal library — plain JS
// `number` end to end — so this exists to remove the specific float
// artefacts that plain multiplication introduces, not to add precision that
// doesn't exist in a binary float.

import type { RoundingMode } from '@/payroll/payroll.types';

/** Shift a decimal exponent without float multiplication: shift(1.005, 2) === 100.5. */
function shiftExponent(value: number, exponent: number): number {
  if (value === 0) return 0;
  const [mantissa, exp] = `${value}e`.split('e');
  return Number(`${mantissa}e${Number(exp === '' ? 0 : exp) + exponent}`);
}

/**
 * Statutory rounding. `precision` is decimal places; negative rounds to tens,
 * hundreds, thousands (ID rounds PPh 21 to whole rupiah, VN PIT to whole dong).
 *
 * `half_up` is AWAY FROM ZERO at exactly .5 — deliberately NOT the behaviour of
 * `Math.round`, which is half-toward-+infinity (Math.round(-2.5) === -2).
 */
export function applyRounding(value: number, mode: RoundingMode, precision: number): number {
  if (!Number.isFinite(value)) {
    throw new Error(`round: value must be finite, got ${value}`);
  }
  const scaled = shiftExponent(value, precision);
  let rounded: number;
  switch (mode) {
    case 'floor':
      rounded = Math.floor(scaled);
      break;
    case 'ceil':
      rounded = Math.ceil(scaled);
      break;
    case 'half_up':
    case 'half_even': {
      const sign = scaled < 0 ? -1 : 1;
      const magnitude = Math.abs(scaled);
      const whole = Math.floor(magnitude);
      const fraction = magnitude - whole;
      let result: number;
      if (fraction > 0.5) result = whole + 1;
      else if (fraction < 0.5) result = whole;
      else if (mode === 'half_up') result = whole + 1;
      else result = whole % 2 === 0 ? whole : whole + 1;
      rounded = sign * result;
      break;
    }
  }
  return shiftExponent(rounded, -precision);
}
