import { forwardRef, type InputHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean;
}

const baseField =
  'w-full rounded-lg border bg-white px-3 py-2 text-sm text-neutral-900 placeholder:text-neutral-400 ' +
  'transition-colors focus:outline-none focus:ring-1 disabled:cursor-not-allowed disabled:bg-neutral-50';

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { className, invalid, ...rest },
  ref,
) {
  return (
    <input
      ref={ref}
      aria-invalid={invalid || undefined}
      className={cn(
        baseField,
        invalid
          ? 'border-danger-border focus:border-danger focus:ring-danger'
          : 'border-neutral-200 focus:border-green-600 focus:ring-green-600',
        className,
      )}
      {...rest}
    />
  );
});

export { baseField };
