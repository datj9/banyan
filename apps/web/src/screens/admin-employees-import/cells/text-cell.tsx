import { useState, type KeyboardEvent } from 'react';

export interface TextCellProps {
  field: string;
  value: string;
  error?: string;
  warning?: string;
  onCommit: (newValue: string) => void;
}

export function TextCell({ value, error, warning, onCommit }: TextCellProps) {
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
      type="text"
      value={draft}
      title={tooltipTitle}
      className={`w-full min-w-[80px] rounded border border-neutral-200 bg-white px-2 py-0.5 text-xs focus:outline-none focus:ring-2 focus:ring-green-400 ${ringClass}`}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={handleKeyDown}
    />
  );
}
