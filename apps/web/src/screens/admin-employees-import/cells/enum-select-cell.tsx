import { useT } from '@/providers/ui-prefs';

export interface EnumSelectCellProps {
  field: string;
  value: string;
  options: string[];
  error?: string;
  warning?: string;
  onCommit: (newValue: string) => void;
}

export function EnumSelectCell({ value, options, error, warning, onCommit }: EnumSelectCellProps) {
  const t = useT();

  const ringClass = error ? 'ring-2 ring-danger' : warning ? 'ring-2 ring-amber' : '';

  const tooltipTitle = error ?? warning ?? undefined;

  return (
    <select
      value={value}
      title={tooltipTitle}
      className={`w-full min-w-[100px] rounded border border-neutral-200 bg-white px-2 py-0.5 text-xs focus:outline-none focus:ring-2 focus:ring-green-400 ${ringClass}`}
      onChange={(e) => onCommit(e.target.value)}
    >
      <option value="">{t('importBatchSelectNone')}</option>
      {options.map((opt) => (
        <option key={opt} value={opt}>
          {opt}
        </option>
      ))}
    </select>
  );
}
