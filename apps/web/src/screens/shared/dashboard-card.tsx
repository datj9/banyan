/**
 * Dashboard card shell with export menu (HR-13).
 *
 * Renders a card with a header (title + "⋯" menu) and slot for chart content.
 * The export menu shows: Download CSV, Download Excel, View full report → (optional).
 * Export errors are surfaced as a dismissible banner under the card header.
 */
import { useState, useRef, useEffect } from 'react';
import { getAccessToken } from '@/lib/api';
import { getUserMessage } from '@/lib/errors';

interface ExportMenuProps {
  csvUrl: string;
  xlsxUrl: string;
  fullReportPath?: string;
  t: (key: string) => string;
  onExportError?: (message: string) => void;
}

function ExportMenu({ csvUrl, xlsxUrl, fullReportPath, t, onExportError }: ExportMenuProps) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  // Close on outside click
  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    if (open) document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [open]);

  function triggerDownload(url: string) {
    const token = getAccessToken();
    fetch(`/api${url}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then(async (r) => {
        if (!r.ok) throw new Error(`Export failed: ${r.status}`);
        const blob = await r.blob();
        const disposition = r.headers.get('Content-Disposition') ?? '';
        const match = disposition.match(/filename="([^"]+)"/);
        const filename = match?.[1] ?? 'export';
        const blobUrl = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = blobUrl;
        anchor.download = filename;
        anchor.click();
        URL.revokeObjectURL(blobUrl);
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : t('dashExportError');
        console.error('[DashboardCard] export error:', err);
        onExportError?.(message);
      });
    setOpen(false);
  }

  return (
    <div className="relative" ref={menuRef}>
      <button
        onClick={() => setOpen((o) => !o)}
        className="rounded-md p-1 text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-600"
        aria-label={t('dashExportMenu')}
      >
        <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 20 20">
          <path d="M10 6a2 2 0 110-4 2 2 0 010 4zM10 12a2 2 0 110-4 2 2 0 010 4zM10 18a2 2 0 110-4 2 2 0 010 4z" />
        </svg>
      </button>

      {open && (
        <div className="absolute end-0 top-8 z-10 w-44 rounded-lg border border-neutral-200 bg-white shadow-lg">
          <button
            onClick={() => triggerDownload(csvUrl)}
            className="block w-full px-4 py-2 text-start text-sm text-neutral-700 hover:bg-neutral-50"
          >
            {t('dashExportCsv')}
          </button>
          <button
            onClick={() => triggerDownload(xlsxUrl)}
            className="block w-full px-4 py-2 text-start text-sm text-neutral-700 hover:bg-neutral-50"
          >
            {t('dashExportXlsx')}
          </button>
          {fullReportPath && (
            <>
              <hr className="border-neutral-100" />
              <a
                href={fullReportPath}
                className="block px-4 py-2 text-sm text-green-700 hover:bg-neutral-50"
                onClick={() => setOpen(false)}
              >
                {t('dashViewFullReport')}
              </a>
            </>
          )}
        </div>
      )}
    </div>
  );
}

interface CardProps {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  isLoading: boolean;
  error: unknown;
  t: (key: string) => string;
  exportMenu?: ExportMenuProps;
}

export function DashboardCard({
  title,
  subtitle,
  children,
  isLoading,
  error,
  t,
  exportMenu,
}: CardProps) {
  const [exportError, setExportError] = useState<string | null>(null);

  function handleExportError(message: string) {
    setExportError(message);
    // Auto-dismiss after 5 s
    setTimeout(() => setExportError(null), 5000);
  }

  return (
    <section className="rounded-xl border border-neutral-200 bg-white p-5">
      {/* Card header */}
      <div className="mb-4 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-neutral-800">{title}</h2>
          {subtitle && <p className="mt-0.5 text-xs text-neutral-500">{subtitle}</p>}
        </div>
        {exportMenu && (
          <ExportMenu
            csvUrl={exportMenu.csvUrl}
            xlsxUrl={exportMenu.xlsxUrl}
            fullReportPath={exportMenu.fullReportPath}
            t={t}
            onExportError={handleExportError}
          />
        )}
      </div>

      {/* Export error banner */}
      {exportError && (
        <div
          role="alert"
          className="mb-3 rounded-lg border border-danger-border bg-danger-bg px-3 py-2 text-sm text-danger"
        >
          {exportError}
        </div>
      )}

      {/* Loading state */}
      {isLoading && (
        <div className="flex h-40 items-center justify-center">
          <div className="h-6 w-6 animate-spin rounded-full border-2 border-neutral-200 border-t-green-600" />
        </div>
      )}

      {/* Error state — per-card, using getUserMessage pattern */}
      {Boolean(error) && !isLoading && (
        <div className="rounded-lg border border-danger-border bg-danger-bg px-3 py-2 text-sm text-danger">
          {getUserMessage(error, t, t('unexpectedError'))}
        </div>
      )}

      {/* Content slot */}
      {!isLoading && !error && children}
    </section>
  );
}
