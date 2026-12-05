import { useMemo, useState, useEffect, useCallback, type ChangeEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, Upload, FileSpreadsheet, AlertCircle } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { getUserMessage } from '@/lib/errors';
import { useT } from '@/providers/ui-prefs';
import {
  deriveInitialRows,
  applyCellEdit,
  deleteRow,
  countErrors,
  type EditableRow,
  type RowValidation,
  type CellErrorMap,
  type Mapping,
  type ImportField,
} from '@/screens/admin-employees-import/edit-preview-state';
import { useValidate, type ValidateRowResult } from '@/screens/admin-employees-import/use-validate';
import { MappingPanel } from '@/screens/admin-employees-import/mapping-panel';
import { PreviewTable } from '@/screens/admin-employees-import/preview-table';
import { ResultPanel } from '@/screens/admin-employees-import/result-panel';
import { ConfirmDeleteDialog } from '@/screens/admin-employees-import/confirm-delete-dialog';

interface AllowedValues {
  jobGrades: string[];
  countries: string[];
  employmentStatuses: string[];
}

interface PreviewResponse {
  headers: string[];
  mapping: Mapping;
  confidence: number;
  fields: readonly ImportField[];
  rowCount: number;
  rawRows: Record<string, string>[];
  allowedValues?: AllowedValues;
}

interface CommitResult {
  index: number;
  email: string;
  ok: boolean;
  error?: string;
  employeeCode?: string;
  password?: string;
}

interface CommitResponse {
  summary: { total: number; created: number; failed: number };
  results: CommitResult[];
}

export function AdminEmployeesImport() {
  const t = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [error, setError] = useState<string | null>(null);
  const [commitResult, setCommitResult] = useState<CommitResponse | null>(null);

  // Phase 4: editable row state + validations
  const [editableRows, setEditableRows] = useState<EditableRow[]>([]);
  const [validations, setValidations] = useState<Map<string, RowValidation>>(new Map());
  const [validateUnavailable, setValidateUnavailable] = useState(false);

  // Phase 6: row delete state
  const [pendingDeleteRowId, setPendingDeleteRowId] = useState<string | null>(null);

  // Stable callbacks so useValidate receives the same references across renders.
  const handleValidateResult = useCallback(
    (results: ValidateRowResult[], rowsSnapshot: EditableRow[]) => {
      setValidations((prev) => {
        const updated = new Map(prev);
        for (const result of results) {
          const row = rowsSnapshot[result.index];
          if (!row) continue;
          const cellErrors: CellErrorMap = result.cellErrors;
          const warnings: CellErrorMap = result.warnings;
          updated.set(row.id, { cellErrors, warnings });
        }
        return updated;
      });
    },
    [],
  );

  const handleValidateUnavailable = useCallback(() => {
    setValidateUnavailable(true);
  }, []);

  const { validateAll, validateOne } = useValidate({
    onResult: handleValidateResult,
    onUnavailable: handleValidateUnavailable,
  });

  // Typeahead data — fetched once on mount, cached for the session.
  const costCenterNamesQuery = useQuery({
    queryKey: ['admin', 'cost-center-names'],
    queryFn: () => apiFetch<{ costCenterNames: string[] }>('/admin/employees/cost-center-names'),
    staleTime: Infinity,
  });
  const employeesQuery = useQuery({
    queryKey: ['admin', 'employees-list-for-import'],
    queryFn: () => apiFetch<{ employees: Array<{ email: string }> }>('/admin/employees'),
    staleTime: Infinity,
  });
  const costCenterNames = costCenterNamesQuery.data?.costCenterNames ?? [];
  const employeeEmails = (employeesQuery.data?.employees ?? []).map((e) => e.email);

  const previewMut = useMutation({
    mutationFn: async (f: File) => {
      const fd = new FormData();
      fd.append('file', f);
      return apiFetch<PreviewResponse>('/admin/employees/import/preview', {
        method: 'POST',
        body: fd,
      });
    },
    onSuccess: (res) => {
      setPreview(res);
      setMapping(res.mapping);
      setError(null);
      setCommitResult(null);
      setValidateUnavailable(false);
    },
    onError: (e) => setError(getUserMessage(e, t, 'Preview failed')),
  });

  const commitMut = useMutation({
    mutationFn: async (rows: Partial<Record<ImportField, string>>[]) =>
      apiFetch<CommitResponse>('/admin/employees/import/commit', {
        method: 'POST',
        body: JSON.stringify({ rows, onDuplicate: 'skip' }),
      }),
    onSuccess: (res) => {
      setCommitResult(res);
      void qc.invalidateQueries({ queryKey: ['admin', 'employees'] });
      setError(null);
    },
    onError: (e) => setError(getUserMessage(e, t, 'Import failed')),
  });

  // Derive editable rows from raw rows whenever preview or mapping changes.
  const derivedRows = useMemo(() => {
    if (!preview) return [];
    return deriveInitialRows(preview.rawRows, mapping, preview.headers);
  }, [preview, mapping]);

  // Sync derived rows into state and fire validate-all on the newly derived rows.
  // validateAll is stable because useValidate wraps it in useCallback(deps: [doValidate])
  // and doValidate is stable because opts callbacks are wrapped above in useCallback([]).
  useEffect(() => {
    setEditableRows(derivedRows);
    setValidations(new Map());
    if (derivedRows.length > 0) {
      validateAll(derivedRows);
    }
  }, [derivedRows, validateAll]);

  const handleFile = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0] ?? null;
    setFile(f);
    setPreview(null);
    setCommitResult(null);
    setError(null);
    setEditableRows([]);
    setValidations(new Map());
  };

  const handleUpload = () => {
    if (!file) return;
    setError(null);
    setCommitResult(null);
    previewMut.mutate(file);
  };

  const handleCommit = () => {
    if (!preview) return;
    setError(null);
    commitMut.mutate(editableRows.map((r) => r.values));
  };

  const errorCount = countErrors(validations);

  const handleCellCommit = useCallback(
    (rowId: string, field: ImportField, newValue: string) => {
      const updatedRows = applyCellEdit(editableRows, rowId, field, newValue);
      setEditableRows(updatedRows);
      const rowIndex = updatedRows.findIndex((r) => r.id === rowId);
      if (rowIndex >= 0) {
        validateOne(rowIndex, updatedRows);
      }
    },
    [editableRows, validateOne],
  );

  const handleDeleteConfirm = useCallback(() => {
    if (!pendingDeleteRowId) return;
    const result = deleteRow(editableRows, validations, pendingDeleteRowId);
    setEditableRows(result.rows);
    setValidations(result.validations);
    setPendingDeleteRowId(null);
  }, [editableRows, validations, pendingDeleteRowId]);

  const handleDeleteCancel = useCallback(() => {
    setPendingDeleteRowId(null);
  }, []);

  const pendingDeleteLabel = useMemo(() => {
    if (!pendingDeleteRowId) return '';
    const row = editableRows.find((r) => r.id === pendingDeleteRowId);
    return row?.values.email ?? row?.values.fullName ?? pendingDeleteRowId;
  }, [pendingDeleteRowId, editableRows]);

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate({ to: '/admin/employees' })}
          className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-neutral-100"
          aria-label={t('back')}
        >
          <ChevronLeft size={20} />
        </button>
        <div className="flex-1">
          <h1 className="text-xl font-bold tracking-tight text-green-700">
            {t('importBatchTitle')}
          </h1>
          <p className="text-sm text-neutral-500">{t('importBatchSubtitle')}</p>
        </div>
      </div>

      {commitResult ? (
        <ResultPanel
          result={commitResult}
          onAnother={() => {
            setFile(null);
            setPreview(null);
            setMapping({});
            setCommitResult(null);
            setEditableRows([]);
            setValidations(new Map());
          }}
          onDone={() => navigate({ to: '/admin/employees' })}
        />
      ) : (
        <>
          <section className="rounded-xl border border-neutral-200 bg-white p-5 space-y-3">
            <h2 className="text-sm font-semibold text-green-700">{t('importBatchStep1')}</h2>
            <div className="flex items-center gap-3">
              <label className="flex flex-1 cursor-pointer items-center gap-2 rounded-lg border border-dashed border-neutral-300 bg-neutral-50 px-4 py-3 hover:border-green-600">
                <FileSpreadsheet size={18} className="text-neutral-500" />
                <span className="flex-1 truncate text-sm text-neutral-600">
                  {file ? file.name : t('importBatchChooseFile')}
                </span>
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
                  className="hidden"
                  onChange={handleFile}
                />
              </label>
              <button
                type="button"
                onClick={handleUpload}
                disabled={!file || previewMut.isPending}
                className="inline-flex items-center gap-2 rounded-lg bg-green-700 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-40 enabled:hover:bg-green-800"
              >
                <Upload size={14} />
                {previewMut.isPending ? t('importBatchAnalyzing') : t('importBatchAnalyzeBtn')}
              </button>
            </div>
            {error && (
              <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
                {error}
              </p>
            )}
          </section>

          {preview && (
            <>
              <MappingPanel preview={preview} mapping={mapping} onChange={setMapping} />

              {validateUnavailable && (
                <div className="rounded-md border border-amber-border bg-amber-bg px-3 py-2 text-xs text-amber-strong">
                  <AlertCircle size={14} className="me-1 inline-block" />
                  {t('importBatchValidateUnavailable')}
                </div>
              )}

              <PreviewTable
                preview={preview}
                mapping={mapping}
                rows={editableRows}
                validations={validations}
                allowedValues={preview.allowedValues}
                costCenterNames={costCenterNames}
                employeeEmails={employeeEmails}
                onCellCommit={handleCellCommit}
                onDeleteRow={setPendingDeleteRowId}
              />

              <div className="flex items-center justify-between rounded-xl border border-neutral-200 bg-white p-5">
                <div>
                  <p className="text-sm font-semibold text-green-700">
                    {editableRows.length} {t('importBatchRowsReady')}
                  </p>
                  <p className="text-xs text-neutral-500">{t('importBatchSkipHint')}</p>
                </div>
                <button
                  type="button"
                  onClick={handleCommit}
                  disabled={(!validateUnavailable && errorCount > 0) || commitMut.isPending}
                  className="rounded-lg bg-green-700 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-40 enabled:hover:bg-green-800"
                >
                  {commitMut.isPending
                    ? t('importBatchImporting')
                    : errorCount > 0
                      ? `${t('importBatchImportBtn')} ${editableRows.length} ${t('importBatchRowsSuffix')} (${errorCount} ${t('importBatchErrorsSuffix')})`
                      : `${t('importBatchImportBtn')} ${editableRows.length} ${t('importBatchRowsSuffix')}`}
                </button>
              </div>

              <ConfirmDeleteDialog
                rowLabel={pendingDeleteLabel}
                isOpen={pendingDeleteRowId !== null}
                onConfirm={handleDeleteConfirm}
                onCancel={handleDeleteCancel}
              />
            </>
          )}
        </>
      )}
    </div>
  );
}
