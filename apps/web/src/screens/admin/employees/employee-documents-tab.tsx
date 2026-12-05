import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2, FileText, Download, Upload } from 'lucide-react';
import { apiFetch, getAccessToken } from '@/lib/api';
import { getUserMessage } from '@/lib/errors';
import { formatDate, useDateFormat } from '@/lib/date-format';
import type { Employee } from './admin-employees';

type EmployeeDocumentKind = 'contract' | 'id_document' | 'certificate' | 'other';

interface EmployeeDocument {
  id: string;
  employeeId: string;
  uploadedByUserId: string | null;
  kind: EmployeeDocumentKind;
  originalName: string;
  contentType: string;
  sizeBytes: number;
  notes: string | null;
  uploadedAt: string;
}

const DOCUMENT_KIND_OPTIONS: EmployeeDocumentKind[] = [
  'contract',
  'id_document',
  'certificate',
  'other',
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const inputClass =
  'h-10 w-full rounded-md border border-neutral-200 bg-white px-3 text-sm outline-none focus:border-green-600';

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
        {label}
      </label>
      {children}
    </div>
  );
}

function DocumentsTab({ employee, t }: { employee: Employee; t: (k: string) => string }) {
  const dateFormat = useDateFormat();
  const qc = useQueryClient();
  const [kind, setKind] = useState<EmployeeDocumentKind>('contract');
  const [notes, setNotes] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);

  const docsQ = useQuery({
    queryKey: ['admin', 'employee-documents', employee.id],
    queryFn: () =>
      apiFetch<{ documents: EmployeeDocument[] }>(`/admin/employees/${employee.id}/documents`),
  });

  const upload = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error(t('documentsFileRequired'));
      const body = new FormData();
      body.append('file', file);
      body.append('kind', kind);
      if (notes.trim()) body.append('notes', notes.trim());
      return apiFetch<{ document: EmployeeDocument }>(`/admin/employees/${employee.id}/documents`, {
        method: 'POST',
        body,
      });
    },
    onSuccess: () => {
      setFile(null);
      setNotes('');
      setKind('contract');
      setError(null);
      void qc.invalidateQueries({ queryKey: ['admin', 'employee-documents', employee.id] });
    },
    onError: (err) => setError(getUserMessage(err, t, t('errorSaveFailed'))),
  });

  const remove = useMutation({
    mutationFn: (documentId: string) =>
      apiFetch(`/admin/employees/${employee.id}/documents/${documentId}`, { method: 'DELETE' }),
    onSuccess: () => {
      setError(null);
      void qc.invalidateQueries({ queryKey: ['admin', 'employee-documents', employee.id] });
    },
    onError: (err) => setError(getUserMessage(err, t, t('errorSaveFailed'))),
  });

  const documents = docsQ.data?.documents ?? [];

  return (
    <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
      <div className="space-y-1">
        <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
          {t('documentControl')}
        </p>
        <p className="text-xs text-neutral-500">{t('documentControlHint')}</p>
      </div>

      <div className="space-y-3 rounded-xl border border-neutral-200 bg-neutral-50 p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('documentKind')}>
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as EmployeeDocumentKind)}
              className={inputClass}
            >
              {DOCUMENT_KIND_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {t(`documentKind_${option}`)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={`${t('notes')} (${t('optional')})`}>
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className={inputClass}
            />
          </Field>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <Field label={t('employeeDocument')}>
            <input
              type="file"
              accept=".pdf,.doc,.docx,image/jpeg,image/png"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="block w-full text-sm text-neutral-600 file:mr-3 file:rounded-md file:border-0 file:bg-green-700 file:px-3 file:py-2 file:text-sm file:font-medium file:text-white hover:file:bg-green-800"
            />
          </Field>
          <button
            type="button"
            onClick={() => upload.mutate()}
            disabled={!file || upload.isPending}
            className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-green-700 px-3 py-2 text-sm font-medium text-white hover:bg-green-800 disabled:opacity-50 sm:w-auto"
          >
            <Upload size={16} />
            {upload.isPending ? t('loading') : t('uploadDocument')}
          </button>
        </div>
        {error && (
          <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
            {error}
          </p>
        )}
      </div>

      {docsQ.isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}
      {!docsQ.isLoading && documents.length === 0 && (
        <div className="rounded-xl border border-dashed border-neutral-300 bg-white p-6 text-center">
          <p className="text-sm text-neutral-500">{t('noEmployeeDocuments')}</p>
        </div>
      )}
      <div className="space-y-2">
        {documents.map((doc) => (
          <div
            key={doc.id}
            className="flex flex-col gap-3 rounded-xl border border-neutral-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex min-w-0 gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-neutral-100 text-green-700">
                <FileText size={18} />
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-green-700">{doc.originalName}</p>
                <p className="text-xs text-neutral-500">
                  {t(`documentKind_${doc.kind}`)} · {formatBytes(doc.sizeBytes)} ·{' '}
                  {formatDate(doc.uploadedAt, dateFormat)}
                </p>
                {doc.notes && <p className="mt-1 text-xs text-neutral-500">{doc.notes}</p>}
              </div>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  void (async () => {
                    const res = await fetch(
                      `/api/admin/employees/${employee.id}/documents/${doc.id}/download`,
                      {
                        headers: { Authorization: `Bearer ${getAccessToken() ?? ''}` },
                      },
                    );
                    if (!res.ok) return;
                    const blob = await res.blob();
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = doc.originalName;
                    a.click();
                    URL.revokeObjectURL(url);
                  })();
                }}
                className="inline-flex items-center justify-center gap-1 rounded-md border border-neutral-200 px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
              >
                <Download size={14} />
                {t('download')}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (window.confirm(t('deleteDocumentConfirm'))) remove.mutate(doc.id);
                }}
                disabled={remove.isPending}
                className="inline-flex items-center justify-center gap-1 rounded-md border border-danger-border px-3 py-1.5 text-xs font-medium text-danger hover:bg-danger-bg disabled:opacity-50"
              >
                <Trash2 size={14} />
                {t('delete')}
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export { DocumentsTab };
