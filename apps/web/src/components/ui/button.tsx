import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const buttonStyles = cva(
  [
    'inline-flex items-center justify-center gap-2 rounded-lg font-semibold',
    'transition-colors duration-150',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-600 focus-visible:ring-offset-2',
    'disabled:cursor-not-allowed disabled:opacity-50',
    'active:translate-y-px',
  ],
  {
    variants: {
      variant: {
        primary: 'bg-green-700 text-white hover:bg-green-800 disabled:hover:bg-green-700',
        secondary:
          'border border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50 disabled:hover:bg-white',
        ghost: 'text-green-700 hover:bg-green-50 disabled:hover:bg-transparent',
        danger: 'bg-danger text-white hover:bg-danger-strong disabled:hover:bg-danger',
        dangerOutline:
          'border border-danger-border bg-white text-danger hover:bg-danger-bg disabled:hover:bg-white',
      },
      size: {
        sm: 'px-3 py-1.5 text-xs',
        md: 'px-4 py-2 text-sm',
        lg: 'px-5 py-2.5 text-sm',
      },
      fullWidth: {
        true: 'w-full',
        false: '',
      },
    },
    defaultVariants: {
      variant: 'primary',
      size: 'md',
      fullWidth: false,
    },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonStyles> {}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant, size, fullWidth, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(buttonStyles({ variant, size, fullWidth }), className)}
      {...rest}
    />
  );
});
