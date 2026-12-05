import { Send, Trash2 } from 'lucide-react';
import type { UseMutationResult } from '@tanstack/react-query';
import { useT } from '@/providers/ui-prefs';

interface DraftActionsProps {
  deleteMutation: UseMutationResult<unknown, Error, void>;
  submitMutation: UseMutationResult<unknown, Error, void>;
}

export function DraftActions({ deleteMutation, submitMutation }: DraftActionsProps) {
  const t = useT();
  return (
    <div className="flex flex-wrap justify-end gap-2">
      <button
        disabled={deleteMutation.isPending}
        onClick={() => {
          if (!confirm(t('confirmDeleteDraft'))) return;
          deleteMutation.mutate();
        }}
        className="inline-flex items-center gap-1.5 rounded-lg border border-danger-border bg-white px-4 py-2 text-sm font-semibold text-danger hover:bg-danger-bg disabled:opacity-50"
      >
        <Trash2 size={14} /> {t('deleteDraft')}
      </button>
      <button
        disabled={submitMutation.isPending}
        onClick={() => {
          if (!confirm(t('confirmSubmitDraft'))) return;
          submitMutation.mutate();
        }}
        className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50"
      >
        <Send size={14} /> {submitMutation.isPending ? '…' : t('submitDraft')}
      </button>
    </div>
  );
}
