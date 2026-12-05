import { forwardRef, type HTMLAttributes } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const cardStyles = cva('rounded-xl', {
  variants: {
    variant: {
      surface: 'border border-neutral-200 bg-white',
      raised: 'border border-neutral-200 bg-white shadow-sm',
      tinted: 'border border-green-100 bg-green-50/40',
      muted: 'border border-dashed border-neutral-300 bg-neutral-50',
    },
    padding: {
      none: '',
      sm: 'p-3',
      md: 'p-4',
      lg: 'p-5',
      xl: 'p-6',
    },
  },
  defaultVariants: {
    variant: 'surface',
    padding: 'md',
  },
});

export interface CardProps
  extends HTMLAttributes<HTMLDivElement>, VariantProps<typeof cardStyles> {}

export const Card = forwardRef<HTMLDivElement, CardProps>(function Card(
  { className, variant, padding, ...rest },
  ref,
) {
  return <div ref={ref} className={cn(cardStyles({ variant, padding }), className)} {...rest} />;
});
