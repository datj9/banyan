import { useRef, useState, useEffect } from 'react';
import { Loader2, Sparkles, AlertTriangle, Check } from 'lucide-react';
import { apiStreamFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage } from '@/lib/errors';

export interface ScannedReceipt {
  vendor: string;
  date: string; // YYYY-MM-DD
  amount: number;
  currency: string;
  category: 'meals' | 'transport' | 'accommodation' | 'medical' | 'office' | 'other';
  taxAmount: number | null;
  notes: string | null;
  ocrConfidence: number;
  ocrSource: 'vision' | 'tesseract';
  requiresReview: boolean;
  rawText: string;
}

interface Props {
  onScanned: (data: ScannedReceipt, file: File) => void;
}

async function* readSSE(response: Response): AsyncGenerator<{ event: string; data: string }> {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const parts = buffer.split('\n\n');
    buffer = parts.pop() || '';

    for (const part of parts) {
      if (!part.trim()) continue;
      let event = 'message';
      let data = '';
      for (const line of part.split('\n')) {
        if (line.startsWith('event: ')) event = line.slice(7);
        else if (line.startsWith('data: ')) data = line.slice(6);
      }
      if (data) yield { event, data };
    }
  }
}

export function ReceiptScanner({ onScanned }: Props) {
  const t = useT();
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<Partial<ScannedReceipt>>({});

  // Abort any in-flight SSE stream on unmount
  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  const onFile = async (file: File) => {
    // Abort previous scan if still running
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setError(null);
    setScanning(true);
    setProgress({});
    try {
      const fd = new FormData();
      fd.append('receipt', file);
      const response = await apiStreamFetch('/receipts/scan/stream', {
        method: 'POST',
        body: fd,
        signal: controller.signal,
      });

      for await (const { event, data } of readSSE(response)) {
        if (event === 'partial') {
          const partial = JSON.parse(data) as Partial<ScannedReceipt>;
          setProgress((prev) => ({ ...prev, ...partial }));
        } else if (event === 'done') {
          const full = JSON.parse(data) as ScannedReceipt;
          onScanned(full, file);
          break;
        } else if (event === 'error') {
          const errPayload = JSON.parse(data) as { message: string };
          setError(errPayload.message);
          break;
        }
      }
    } catch (err) {
      // Don't show error when scan was intentionally aborted (unmount or re-scan)
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setError(getUserMessage(err, t, t('scanFailed')));
    } finally {
      setScanning(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  return (
    <div className="rounded-xl border border-green-100 bg-green-50/40 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-1.5 text-sm font-semibold text-green-700">
            <Sparkles size={14} /> {t('scanReceipt')}
          </p>
          <p className="mt-1 text-xs text-neutral-600">{t('scanReceiptHint')}</p>
        </div>
        <button
          onClick={() => inputRef.current?.click()}
          disabled={scanning}
          className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3 py-2 text-xs font-semibold text-white hover:bg-green-800 disabled:opacity-50"
        >
          {scanning ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
          {scanning ? t('scanning') : t('upload')}
        </button>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void onFile(f);
        }}
      />

      {scanning && (
        <div className="mt-3 space-y-2 rounded-lg border border-green-200 bg-green-50/60 p-3">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-green-700">
            <Loader2 size={12} className="animate-spin" /> {t('readingReceipt')}
          </p>
          {progress.vendor && (
            <p className="flex items-center gap-1.5 text-xs text-neutral-700">
              <Check size={12} className="text-green-600" /> {t('foundVendor')}: {progress.vendor}
            </p>
          )}
          {progress.amount != null && progress.amount > 0 && (
            <p className="flex items-center gap-1.5 text-xs text-neutral-700">
              <Check size={12} className="text-green-600" /> {t('foundAmount')}: {progress.amount}{' '}
              {progress.currency}
            </p>
          )}
          {progress.date && (
            <p className="flex items-center gap-1.5 text-xs text-neutral-700">
              <Check size={12} className="text-green-600" /> {t('foundDate')}: {progress.date}
            </p>
          )}
          {progress.category && progress.category !== 'other' && (
            <p className="flex items-center gap-1.5 text-xs text-neutral-700">
              <Check size={12} className="text-green-600" /> {t('foundCategory')}:{' '}
              {progress.category}
            </p>
          )}
        </div>
      )}

      {error && (
        <p className="mt-3 flex items-center gap-1.5 rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          <AlertTriangle size={12} /> {error}
        </p>
      )}
    </div>
  );
}
