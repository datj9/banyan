import { type HTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

/**
 * Shape-matching loading placeholder. Compose several to mirror the layout
 * that will load, instead of a generic centered spinner.
 */
export function Skeleton({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden
      className={cn('animate-pulse rounded-md bg-neutral-100', className)}
      {...rest}
    />
  );
}
