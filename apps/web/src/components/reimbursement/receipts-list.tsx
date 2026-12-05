import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';

export interface ApiReceiptFile {
  id: string;
  claimId: string;
  originalName: string;
  contentType: string;
  sizeBytes: number;
  uploadedAt: string;
}

interface ReceiptsListProps {
  claimId: string;
  files: ApiReceiptFile[];
  loading: boolean;
}

export function ReceiptsList({ claimId, files, loading }: ReceiptsListProps) {
  const t = useT();
  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-5">
      <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-neutral-500">
        {t('receipts')}
      </p>
      {loading && <p className="text-sm text-neutral-500">{t('loading')}</p>}
      {!loading && files.length === 0 && (
        <p className="text-sm text-neutral-500">{t('noReceiptsAttached')}</p>
      )}
      <ul className="space-y-2">
        {files.map((f) => (
          <li
            key={f.id}
            className="flex items-center justify-between gap-3 border-b border-neutral-100 pb-2 last:border-0 last:pb-0"
          >
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-green-700">{f.originalName}</p>
              <p className="text-xs text-neutral-500">
                {(f.sizeBytes / 1024).toFixed(0)} KB · {f.contentType}
              </p>
            </div>
            <button
              type="button"
              onClick={async () => {
                const { url } = await apiFetch<{ url: string }>(
                  `/files/receipts/${claimId}/${f.id}/download-url`,
                  { method: 'POST' },
                );
                window.open(url, '_blank', 'noreferrer');
              }}
              className="rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-xs font-semibold text-green-700 hover:bg-neutral-50"
            >
              {t('open')}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
