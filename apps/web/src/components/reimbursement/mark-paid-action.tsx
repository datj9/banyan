import { BadgeDollarSign } from 'lucide-react';
import type { UseMutationResult } from '@tanstack/react-query';
import { useT } from '@/providers/ui-prefs';

interface MarkPaidActionProps {
  markPaidMutation: UseMutationResult<unknown, Error, void>;
}

export function MarkPaidAction({ markPaidMutation }: MarkPaidActionProps) {
  const t = useT();
  return (
    <div className="flex justify-end">
      <button
        disabled={markPaidMutation.isPending}
        onClick={() => {
          if (!confirm(t('confirmMarkPaid'))) return;
          markPaidMutation.mutate();
        }}
        className="inline-flex items-center gap-1.5 rounded-lg bg-info px-4 py-2 text-sm font-semibold text-white hover:bg-info disabled:opacity-50"
      >
        <BadgeDollarSign size={14} /> {markPaidMutation.isPending ? '…' : t('markAsPaid')}
      </button>
    </div>
  );
}
