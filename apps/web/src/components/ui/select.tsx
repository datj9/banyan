import { forwardRef, type SelectHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';
import { baseField } from './input';

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  invalid?: boolean;
}

/**
 * Native select styled to match Input/Textarea. The chevron is drawn as an
 * inline SVG background so the field still reads as a dropdown after
 * `appearance-none` removes the platform indicator. For rich multi-select
 * or searchable selects, use the Radix-based component instead.
 */
const chevronBg =
  'bg-[length:14px_14px] bg-[right_0.75rem_center] bg-no-repeat ' +
  "bg-[url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20' fill='none' stroke='%234A4A4A' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'><polyline points='5 8 10 13 15 8'/></svg>\")]";

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { className, invalid, children, ...rest },
  ref,
) {
  return (
    <select
      ref={ref}
      aria-invalid={invalid || undefined}
      className={cn(
        baseField,
        'appearance-none pe-9',
        chevronBg,
        invalid
          ? 'border-danger-border focus:border-danger focus:ring-danger'
          : 'border-neutral-200 focus:border-green-600 focus:ring-green-600',
        className,
      )}
      {...rest}
    >
      {children}
    </select>
  );
});
