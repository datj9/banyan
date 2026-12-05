import { useState, type KeyboardEvent } from 'react';

export interface DateCellProps {
  field: string;
  value: string;
  error?: string;
  warning?: string;
  onCommit: (newValue: string) => void;
}

export function DateCell({ value, error, warning, onCommit }: DateCellProps) {
  const [draft, setDraft] = useState(value);

  const ringClass = error ? 'ring-2 ring-danger' : warning ? 'ring-2 ring-amber' : '';

  const tooltipTitle = error ?? warning ?? undefined;

  function commit() {
    if (draft !== value) onCommit(draft);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.currentTarget.blur();
    }
  }

  return (
    <input
      type="date"
      value={draft}
      title={tooltipTitle}
      placeholder="YYYY-MM-DD"
      className={`w-full min-w-[120px] rounded border border-neutral-200 bg-white px-2 py-0.5 text-xs focus:outline-none focus:ring-2 focus:ring-green-400 ${ringClass}`}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={handleKeyDown}
    />
  );
}
