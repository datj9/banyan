import { forwardRef, type HTMLAttributes } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

/**
 * Generic tone badge. For claim/request workflow statuses use the
 * domain-specific `StatusBadge` instead — it owns the status→tone mapping.
 */
const badgeStyles = cva(
  'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ring-1 ring-inset',
  {
    variants: {
      tone: {
        success: 'bg-success-bg text-success ring-success-border',
        warning: 'bg-amber-bg text-amber ring-amber-border',
        danger: 'bg-danger-bg text-danger ring-danger-border',
        info: 'bg-info-bg text-info ring-info-border',
        neutral: 'bg-neutral-100 text-neutral-600 ring-neutral-200',
      },
    },
    defaultVariants: {
      tone: 'neutral',
    },
  },
);

export interface BadgeProps
  extends HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeStyles> {}

export const Badge = forwardRef<HTMLSpanElement, BadgeProps>(function Badge(
  { className, tone, ...rest },
  ref,
) {
  return <span ref={ref} className={cn(badgeStyles({ tone }), className)} {...rest} />;
});
