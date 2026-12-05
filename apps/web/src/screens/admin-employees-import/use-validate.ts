/**
 * Custom hook that wraps POST /admin/employees/import/validate.
 *
 * Holds one AbortController per row-id so that editing a cell while
 * validation is in flight for that row cancels the previous request.
 */

import { useRef, useCallback } from 'react';
import { apiFetch } from '@/lib/api';
import type { ImportField, EditableRow } from '@/screens/admin-employees-import/edit-preview-state';

export interface ValidateRowResult {
  index: number;
  cellErrors: Partial<Record<ImportField, string>>;
  warnings: Partial<Record<ImportField, string>>;
}

export interface ValidateResponse {
  results: ValidateRowResult[];
  allowedValues: {
    jobGrades: string[];
    countries: string[];
    employmentStatuses: string[];
  };
}

export interface UseValidateOptions {
  /**
   * Called with validation results and the row snapshot that was validated,
   * so callers can map result.index → row.id without needing a mutable ref.
   */
  onResult: (results: ValidateRowResult[], rows: EditableRow[]) => void;
  onUnavailable: () => void;
}

export interface UseValidateReturn {
  validateAll: (rows: EditableRow[]) => void;
  validateOne: (rowIndex: number, rows: EditableRow[]) => void;
}

// Single abort controller key for "all rows" batch.
const BATCH_KEY = '__batch__';

export function useValidate(opts: UseValidateOptions): UseValidateReturn {
  // Track AbortControllers per row-id to cancel in-flight requests on new edits.
  const controllersRef = useRef<Map<string, AbortController>>(new Map());
  // Once unavailable, stop firing (until next fresh batch via validateAll).
  const unavailableRef = useRef(false);

  // Depend on the individual callbacks rather than the `opts` object: parents
  // pass a fresh object literal every render, but callers wrap both callbacks
  // in `useCallback([])` so they are reference-stable. Depending on `opts`
  // would recreate `doValidate` every render and re-fire the caller's
  // `useEffect([..., validateAll])`, looping infinitely against mocked fetches
  // (heap-exhausts the vitest worker).
  const { onResult, onUnavailable } = opts;

  const doValidate = useCallback(
    (rows: EditableRow[], rowIndex?: number) => {
      if (unavailableRef.current && rowIndex != null) return;

      // Determine abort controller key: use the specific row's id for per-row
      // validation, or the BATCH_KEY for full-batch.
      const controllerKey = rowIndex != null ? (rows[rowIndex]?.id ?? BATCH_KEY) : BATCH_KEY;

      controllersRef.current.get(controllerKey)?.abort();
      const controller = new AbortController();
      controllersRef.current.set(controllerKey, controller);

      const rowsPayload = rows.map((r) => ({ ...r.values }));
      const body =
        rowIndex != null ? { rows: rowsPayload, rowIndices: [rowIndex] } : { rows: rowsPayload };

      apiFetch<ValidateResponse>('/admin/employees/import/validate', {
        method: 'POST',
        body: JSON.stringify(body),
        signal: controller.signal,
      })
        .then((response) => {
          // Reset unavailable flag on success of a full batch.
          if (rowIndex == null) unavailableRef.current = false;
          onResult(response.results, rows);
        })
        .catch((err: unknown) => {
          if (err instanceof DOMException && err.name === 'AbortError') return;
          // Any 5xx or network failure → unavailable
          unavailableRef.current = true;
          onUnavailable();
        });
    },
    [onResult, onUnavailable],
  );

  const validateAll = useCallback(
    (rows: EditableRow[]) => {
      unavailableRef.current = false;
      doValidate(rows);
    },
    [doValidate],
  );

  const validateOne = useCallback(
    (rowIndex: number, rows: EditableRow[]) => {
      doValidate(rows, rowIndex);
    },
    [doValidate],
  );

  return { validateAll, validateOne };
}
