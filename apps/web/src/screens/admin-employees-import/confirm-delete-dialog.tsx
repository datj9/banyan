import { useEffect, useRef } from 'react';
import { useT } from '@/providers/ui-prefs';

export interface ConfirmDeleteDialogProps {
  rowLabel: string;
  isOpen: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDeleteDialog({
  rowLabel,
  isOpen,
  onConfirm,
  onCancel,
}: ConfirmDeleteDialogProps) {
  const t = useT();
  const dialogRef = useRef<HTMLDivElement>(null);
  const confirmBtnRef = useRef<HTMLButtonElement>(null);

  // Move focus into dialog when it opens; restore when it closes.
  useEffect(() => {
    if (isOpen) {
      confirmBtnRef.current?.focus();
    }
  }, [isOpen]);

  // Close on Escape key.
  useEffect(() => {
    if (!isOpen) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onCancel();
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onCancel]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="presentation"
      onClick={(e) => {
        // Close on backdrop click
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-delete-title"
        className="w-full max-w-sm rounded-xl border border-neutral-200 bg-white p-6 shadow-lg"
      >
        <h2 id="confirm-delete-title" className="mb-2 text-sm font-semibold text-neutral-800">
          {t('importBatchDeleteRowTitle')}
        </h2>
        <p className="mb-5 text-xs text-neutral-600">{rowLabel}</p>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-neutral-200 bg-white px-4 py-2 text-xs font-semibold text-neutral-700 hover:bg-neutral-50"
          >
            {t('importBatchDeleteCancel')}
          </button>
          <button
            ref={confirmBtnRef}
            type="button"
            onClick={onConfirm}
            className="rounded-lg bg-danger px-4 py-2 text-xs font-semibold text-white hover:bg-danger"
          >
            {t('importBatchDeleteConfirm')}
          </button>
        </div>
      </div>
    </div>
  );
}
