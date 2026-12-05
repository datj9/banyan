import { useState, useId, type KeyboardEvent } from 'react';

export interface ComboboxCellProps {
  field: string;
  value: string;
  options: string[];
  error?: string;
  warning?: string;
  onCommit: (newValue: string) => void;
}

export function ComboboxCell({
  field,
  value,
  options,
  error,
  warning,
  onCommit,
}: ComboboxCellProps) {
  const [draft, setDraft] = useState(value);
  const listId = `hr-26-${field}-options`;
  // useId gives a stable id per component instance
  const instanceId = useId();
  const uniqueListId = `${listId}-${instanceId}`;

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
    <>
      <input
        type="text"
        list={uniqueListId}
        value={draft}
        title={tooltipTitle}
        className={`w-full min-w-[120px] rounded border border-neutral-200 bg-white px-2 py-0.5 text-xs focus:outline-none focus:ring-2 focus:ring-green-400 ${ringClass}`}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={handleKeyDown}
      />
      <datalist id={uniqueListId}>
        {options.map((opt) => (
          <option key={opt} value={opt} />
        ))}
      </datalist>
    </>
  );
}
