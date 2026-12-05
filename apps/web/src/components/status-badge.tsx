import { cn } from '@/lib/utils';
import type { ClaimStatus } from '@/lib/data';

interface StatusBadgeProps {
  status: ClaimStatus;
  t: (key: string) => string;
}

/**
 * Semantic tone for a status. Collapses 9 statuses into 4 tones so the user
 * scans by meaning, not hue. Visual distinction within a tone comes from
 * the `variant` (solid vs soft) and dot style, not new colors.
 */
type Tone = 'success' | 'warning' | 'danger' | 'neutral';
type Variant = 'solid' | 'soft';

interface StatusVisual {
  tone: Tone;
  variant: Variant;
}

const STATUS_VISUAL: Record<ClaimStatus, StatusVisual> = {
  approved: { tone: 'success', variant: 'solid' },
  paid: { tone: 'success', variant: 'soft' },
  settled: { tone: 'success', variant: 'soft' },

  pending: { tone: 'warning', variant: 'solid' },
  pending_settlement: { tone: 'warning', variant: 'soft' },
  draft: { tone: 'warning', variant: 'soft' },

  rejected: { tone: 'danger', variant: 'solid' },
  change_requested: { tone: 'danger', variant: 'soft' },

  cancelled: { tone: 'neutral', variant: 'soft' },
};

const TONE_CLASSES: Record<Tone, { solid: string; soft: string; dot: string }> = {
  success: {
    solid: 'bg-success-bg text-success ring-success-border',
    soft: 'bg-neutral-50 text-success ring-success-border',
    dot: 'bg-success',
  },
  warning: {
    solid: 'bg-amber-bg text-amber ring-amber-border',
    soft: 'bg-neutral-50 text-amber ring-amber-border',
    dot: 'bg-amber',
  },
  danger: {
    solid: 'bg-danger-bg text-danger ring-danger-border',
    soft: 'bg-neutral-50 text-danger ring-danger-border',
    dot: 'bg-danger',
  },
  neutral: {
    solid: 'bg-neutral-100 text-neutral-600 ring-neutral-200',
    soft: 'bg-neutral-50 text-neutral-500 ring-neutral-200',
    dot: 'bg-neutral-400',
  },
};

export function StatusBadge({ status, t }: StatusBadgeProps) {
  const { tone, variant } = STATUS_VISUAL[status];
  const tone_classes = TONE_CLASSES[tone];

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ring-1 ring-inset',
        variant === 'solid' ? tone_classes.solid : tone_classes.soft,
      )}
    >
      <span
        className={cn(
          'h-1.5 w-1.5 rounded-full',
          tone_classes.dot,
          variant === 'soft' && 'opacity-60 ring-1 ring-inset',
        )}
      />
      {t(status)}
    </span>
  );
}
