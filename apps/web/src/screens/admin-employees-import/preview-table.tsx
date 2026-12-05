import { useMemo } from 'react';
import { AlertCircle, X } from 'lucide-react';
import { useT } from '@/providers/ui-prefs';
import {
  IMPORT_FIELDS,
  type ImportField,
  type EditableRow,
  type RowValidation,
  type Mapping,
} from '@/screens/admin-employees-import/edit-preview-state';
import { FIELD_LABELS } from '@/screens/admin-employees-import/mapping-panel';
import { TextCell } from '@/screens/admin-employees-import/cells/text-cell';
import { DateCell } from '@/screens/admin-employees-import/cells/date-cell';
import { EnumSelectCell } from '@/screens/admin-employees-import/cells/enum-select-cell';
import { ComboboxCell } from '@/screens/admin-employees-import/cells/combobox-cell';

interface AllowedValues {
  jobGrades: string[];
  countries: string[];
  employmentStatuses: string[];
}

const ENUM_FIELDS: ReadonlySet<ImportField> = new Set([
  'jobGrade',
  'employmentStatus',
  'countryCode',
]);
const DATE_FIELDS: ReadonlySet<ImportField> = new Set(['joinDate', 'probationEndDate']);
const COMBOBOX_FIELDS: ReadonlySet<ImportField> = new Set(['costCenterName', 'managerEmail']);

function getEnumOptions(field: ImportField, allowedValues: AllowedValues | undefined): string[] {
  if (!allowedValues) return [];
  switch (field) {
    case 'jobGrade':
      return allowedValues.jobGrades;
    case 'employmentStatus':
      return allowedValues.employmentStatuses;
    case 'countryCode':
      return allowedValues.countries;
    default:
      return [];
  }
}

function getComboboxOptions(
  field: ImportField,
  costCenterNames: string[],
  employeeEmails: string[],
): string[] {
  switch (field) {
    case 'costCenterName':
      return costCenterNames;
    case 'managerEmail':
      return employeeEmails;
    default:
      return [];
  }
}

interface PreviewTableRowProps {
  row: EditableRow;
  activeFields: ImportField[];
  rowValidation: RowValidation | undefined;
  allowedValues: AllowedValues | undefined;
  costCenterNames: string[];
  employeeEmails: string[];
  onCellCommit: (rowId: string, field: ImportField, newValue: string) => void;
  onDeleteRow: (rowId: string) => void;
}

function PreviewTableRow({
  row,
  activeFields,
  rowValidation,
  allowedValues,
  costCenterNames,
  employeeEmails,
  onCellCommit,
  onDeleteRow,
}: PreviewTableRowProps) {
  return (
    <tr className="border-t border-neutral-100">
      <td className="px-2 py-1">
        <button
          type="button"
          aria-label="delete row"
          onClick={() => onDeleteRow(row.id)}
          className="flex h-6 w-6 items-center justify-center rounded text-neutral-400 hover:bg-danger-bg hover:text-danger"
        >
          <X size={12} />
        </button>
      </td>
      {activeFields.map((f) => {
        const cellError = rowValidation?.cellErrors[f];
        const cellWarning = rowValidation?.warnings[f];
        const cellValue = row.values[f] ?? '';
        return (
          <td key={f} className="px-1 py-1 text-neutral-700">
            {ENUM_FIELDS.has(f) ? (
              <EnumSelectCell
                field={f}
                value={cellValue}
                options={getEnumOptions(f, allowedValues)}
                error={cellError}
                warning={cellWarning}
                onCommit={(v) => onCellCommit(row.id, f, v)}
              />
            ) : COMBOBOX_FIELDS.has(f) ? (
              <ComboboxCell
                field={f}
                value={cellValue}
                options={getComboboxOptions(f, costCenterNames, employeeEmails)}
                error={cellError}
                warning={cellWarning}
                onCommit={(v) => onCellCommit(row.id, f, v)}
              />
            ) : DATE_FIELDS.has(f) ? (
              <DateCell
                field={f}
                value={cellValue}
                error={cellError}
                warning={cellWarning}
                onCommit={(v) => onCellCommit(row.id, f, v)}
              />
            ) : (
              <TextCell
                field={f}
                value={cellValue}
                error={cellError}
                warning={cellWarning}
                onCommit={(v) => onCellCommit(row.id, f, v)}
              />
            )}
          </td>
        );
      })}
    </tr>
  );
}

interface PreviewShape {
  rowCount: number;
}

export interface PreviewTableProps {
  preview: PreviewShape;
  mapping: Mapping;
  rows: EditableRow[];
  validations: Map<string, RowValidation>;
  allowedValues?: AllowedValues;
  costCenterNames: string[];
  employeeEmails: string[];
  onCellCommit: (rowId: string, field: ImportField, newValue: string) => void;
  onDeleteRow: (rowId: string) => void;
}

export function PreviewTable({
  preview,
  mapping,
  rows,
  validations,
  allowedValues,
  costCenterNames,
  employeeEmails,
  onCellCommit,
  onDeleteRow,
}: PreviewTableProps) {
  const t = useT();
  const activeFields = useMemo(
    () => IMPORT_FIELDS.filter((f) => Object.values(mapping).some((v) => v === f)),
    [mapping],
  );
  const isMissingEmail = !activeFields.includes('email');

  return (
    <section className="rounded-xl border border-neutral-200 bg-white p-5 space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-semibold text-green-700">{t('importBatchEditPreviewTitle')}</h2>
        <p className="text-xs text-neutral-500">
          {preview.rowCount} {t('importBatchRowTotal')}
        </p>
      </div>
      {isMissingEmail && (
        <p className="flex items-start gap-2 rounded-md border border-amber-border bg-amber-bg px-3 py-2 text-xs text-amber-strong">
          <AlertCircle size={14} className="mt-0.5 flex-shrink-0" />
          <span>{t('importBatchMissingEmailWarning')}</span>
        </p>
      )}
      <div className="overflow-x-auto rounded-lg border border-neutral-200">
        <table className="w-full text-xs">
          <thead className="bg-neutral-50 text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
            <tr>
              <th className="w-8 px-2 py-2" />
              {activeFields.map((f) => (
                <th key={f} className="whitespace-nowrap px-3 py-2 text-left">
                  {FIELD_LABELS[f]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <PreviewTableRow
                key={row.id}
                row={row}
                activeFields={activeFields}
                rowValidation={validations.get(row.id)}
                allowedValues={allowedValues}
                costCenterNames={costCenterNames}
                employeeEmails={employeeEmails}
                onCellCommit={onCellCommit}
                onDeleteRow={onDeleteRow}
              />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
