/**
 * Pure state derivation for the editable import preview.
 * No React imports — all functions are plain and testable.
 */

export const IMPORT_FIELDS = [
  'email',
  'fullName',
  'employeeCode',
  'jobGrade',
  'title',
  'employmentStatus',
  'costCenterName',
  'managerEmail',
  'joinDate',
  'probationEndDate',
  'countryCode',
  'salaryCurrency',
  'phone',
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];
export type Mapping = Record<string, ImportField | 'ignore'>;

export interface EditableRow {
  id: string;
  values: Partial<Record<ImportField, string>>;
}

/** Maps import field names to error/warning strings. Values may be absent for fields without errors. */
export type CellErrorMap = Partial<Record<ImportField, string>>;

export interface RowValidation {
  cellErrors: CellErrorMap;
  warnings: CellErrorMap;
}

/**
 * Derive an initial EditableRow[] from the server's rawRows, applying the
 * active column mapping. Each row gets a stable UUID id.
 */
export function deriveInitialRows(
  rawRows: Record<string, string>[],
  mapping: Mapping,
  headers: string[],
): EditableRow[] {
  return rawRows.map((raw) => {
    const values: Partial<Record<ImportField, string>> = {};
    for (const header of headers) {
      const target = mapping[header];
      if (!target || target === 'ignore') continue;
      const cellValue = raw[header];
      if (cellValue && cellValue.length > 0) {
        values[target as ImportField] = cellValue;
      }
    }
    return { id: crypto.randomUUID(), values };
  });
}

/**
 * Return a new rows array with the cell at (rowId, field) set to newValue.
 * Immutable — does not mutate the input array.
 */
export function applyCellEdit(
  rows: EditableRow[],
  rowId: string,
  field: ImportField,
  newValue: string,
): EditableRow[] {
  return rows.map((row) => {
    if (row.id !== rowId) return row;
    const updatedValues: Partial<Record<ImportField, string>> = {
      ...row.values,
      [field]: newValue,
    };
    return { ...row, values: updatedValues };
  });
}

/**
 * Remove a row and its validation entry from state.
 * Returns new immutable copies of both structures.
 */
export function deleteRow(
  rows: EditableRow[],
  validations: Map<string, RowValidation>,
  rowId: string,
): { rows: EditableRow[]; validations: Map<string, RowValidation> } {
  const updatedRows = rows.filter((row) => row.id !== rowId);
  const updatedValidations = new Map(validations);
  updatedValidations.delete(rowId);
  return { rows: updatedRows, validations: updatedValidations };
}

/**
 * Count the total number of cell errors across all row validations.
 * Warnings are not counted — only cellErrors.
 */
export function countErrors(validations: Map<string, RowValidation>): number {
  let total = 0;
  for (const validation of validations.values()) {
    total += Object.values(validation.cellErrors).filter(Boolean).length;
  }
  return total;
}
