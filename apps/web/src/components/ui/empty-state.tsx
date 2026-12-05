import { type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

interface EmptyStateProps {
  icon?: LucideIcon;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}

/**
 * Composed empty state for lists/dashboards with no data. Prefer this over
 * a bare "Nothing here" paragraph — it gives the user a next step.
 */
export function EmptyState({ icon: Icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center rounded-xl border border-dashed border-neutral-300 bg-neutral-50 px-6 py-12 text-center',
        className,
      )}
    >
      {Icon && (
        <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-green-50 text-green-600">
          <Icon size={22} strokeWidth={1.8} />
        </span>
      )}
      <p className="text-sm font-semibold text-neutral-900">{title}</p>
      {description && (
        <p className="mt-1 max-w-sm text-xs leading-relaxed text-neutral-500">{description}</p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
