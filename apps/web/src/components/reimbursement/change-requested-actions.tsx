import { RefreshCw } from 'lucide-react';
import type { UseMutationResult } from '@tanstack/react-query';
import { useT } from '@/providers/ui-prefs';

interface ChangeRequestedActionsProps {
  resubmitMutation: UseMutationResult<unknown, Error, void>;
}

export function ChangeRequestedActions({ resubmitMutation }: ChangeRequestedActionsProps) {
  const t = useT();
  return (
    <div className="space-y-3">
      <p className="rounded-lg border border-amber-border bg-amber-bg px-3 py-2 text-sm text-amber-strong">
        {t('changesRequestedNote')}
      </p>
      <div className="flex justify-end">
        <button
          disabled={resubmitMutation.isPending}
          onClick={() => resubmitMutation.mutate()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50"
        >
          <RefreshCw size={14} /> {resubmitMutation.isPending ? '…' : t('editResubmit')}
        </button>
      </div>
    </div>
  );
}
