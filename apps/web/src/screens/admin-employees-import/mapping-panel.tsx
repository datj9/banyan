import { useT } from '@/providers/ui-prefs';
import {
  IMPORT_FIELDS,
  type ImportField,
  type Mapping,
} from '@/screens/admin-employees-import/edit-preview-state';

const FIELD_LABELS: Record<ImportField, string> = {
  email: 'Email',
  fullName: 'Full name',
  employeeCode: 'Employee code',
  jobGrade: 'Job grade',
  title: 'Title',
  employmentStatus: 'Employment status',
  costCenterName: 'Department / Cost center',
  managerEmail: 'Manager email',
  joinDate: 'Join date',
  probationEndDate: 'Probation end',
  countryCode: 'Country code',
  salaryCurrency: 'Salary currency',
  phone: 'Phone',
};

interface PreviewShape {
  headers: string[];
  confidence: number;
}

interface MappingPanelProps {
  preview: PreviewShape;
  mapping: Mapping;
  onChange: (m: Mapping) => void;
}

export function MappingPanel({ preview, mapping, onChange }: MappingPanelProps) {
  const t = useT();

  return (
    <section className="rounded-xl border border-neutral-200 bg-white p-5 space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-semibold text-green-700">{t('importBatchMappingTitle')}</h2>
        <p className="text-xs text-neutral-500">
          {t('importBatchMappingConfidence')} {(preview.confidence * 100).toFixed(0)}%
        </p>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {preview.headers.map((header) => (
          <div
            key={header}
            className="flex items-center gap-2 rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2"
          >
            <span className="flex-1 truncate text-xs font-mono text-neutral-700">{header}</span>
            <span className="text-xs text-neutral-400">→</span>
            <select
              value={mapping[header] ?? 'ignore'}
              onChange={(e) =>
                onChange({ ...mapping, [header]: e.target.value as ImportField | 'ignore' })
              }
              className="h-8 rounded border border-neutral-200 bg-white px-2 text-xs"
            >
              <option value="ignore">{t('importBatchIgnoreOption')}</option>
              {IMPORT_FIELDS.map((f) => (
                <option key={f} value={f}>
                  {FIELD_LABELS[f]}
                </option>
              ))}
            </select>
          </div>
        ))}
      </div>
    </section>
  );
}

export { FIELD_LABELS };
