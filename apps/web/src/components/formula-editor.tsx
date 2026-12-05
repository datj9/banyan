import { useState, useRef } from 'react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage } from '@/lib/errors';

interface FormulaEditorProps {
  value: unknown; // FormulaAst
  onChange: (next: unknown) => void;
  countryCode: string;
  context?: {
    syntheticEmployee?: {
      baseSalary: number;
      dependents: number;
      ptkpStatus: string;
      regionCode: string;
    };
    extraComputed?: Record<string, number>;
  };
}

interface PreviewResponse {
  result: number | null;
  error?: string;
}

export function FormulaEditor({ value, onChange, countryCode, context }: FormulaEditorProps) {
  const t = useT();
  const [tab, setTab] = useState<'json' | 'visual'>('json');
  const [parseError, setParseError] = useState<string | null>(null);

  // Preview state
  const defaults = context?.syntheticEmployee;
  const [baseSalary, setBaseSalary] = useState(defaults?.baseSalary ?? 10_000_000);
  const [dependents, setDependents] = useState(defaults?.dependents ?? 0);
  const [ptkpStatus, setPtkpStatus] = useState(defaults?.ptkpStatus ?? 'TK/0');
  const [regionCode, setRegionCode] = useState(defaults?.regionCode ?? '');
  const [previewResult, setPreviewResult] = useState<PreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);

  function handleTextChange(text: string) {
    try {
      const parsed = JSON.parse(text);
      setParseError(null);
      onChange(parsed);
    } catch (e) {
      setParseError(getUserMessage(e, t, t('unexpectedError')));
    }
  }

  async function runPreview() {
    setPreviewLoading(true);
    setPreviewResult(null);
    try {
      const result = await apiFetch<PreviewResponse>('/admin/payroll/components/preview', {
        method: 'POST',
        body: JSON.stringify({
          countryCode,
          formula: value,
          syntheticEmployee: { baseSalary, dependents, ptkpStatus, regionCode },
          extraComputed: context?.extraComputed,
        }),
      });
      setPreviewResult(result);
    } catch (e) {
      setPreviewResult({ result: null, error: getUserMessage(e, t) });
    } finally {
      setPreviewLoading(false);
    }
  }

  return (
    <div className="space-y-3">
      {/* Tab switcher */}
      <div className="flex gap-1 rounded-lg border border-neutral-200 bg-neutral-50 p-1 w-fit">
        <button
          type="button"
          onClick={() => setTab('json')}
          className={[
            'rounded-md px-3 py-1 text-xs font-semibold transition-colors',
            tab === 'json'
              ? 'bg-white text-green-700 shadow-sm'
              : 'text-neutral-500 hover:text-neutral-700',
          ].join(' ')}
        >
          JSON
        </button>
        <button
          type="button"
          onClick={() => setTab('visual')}
          className={[
            'rounded-md px-3 py-1 text-xs font-semibold transition-colors',
            tab === 'visual'
              ? 'bg-white text-green-700 shadow-sm'
              : 'text-neutral-500 hover:text-neutral-700',
          ].join(' ')}
        >
          Visual (coming soon)
        </button>
      </div>

      {tab === 'json' && (
        <div className="space-y-2">
          <p className="text-[10px] text-neutral-500">
            Available ops: const, var, employee_field, constant, add, subtract, multiply, divide,
            min, max, sum, gt, gte, lt, lte, eq, if, bracket_lookup_marginal, rate_lookup_flat
          </p>
          <textarea
            ref={textareaRef}
            rows={12}
            defaultValue={JSON.stringify(value, null, 2)}
            onChange={(e) => handleTextChange(e.target.value)}
            spellCheck={false}
            className={[
              'w-full resize-y rounded-lg border p-3 font-mono text-xs outline-none',
              parseError
                ? 'border-danger-border bg-danger-bg focus:border-danger'
                : 'border-neutral-200 bg-white focus:border-green-400',
            ].join(' ')}
          />
          {parseError && <p className="text-xs text-danger">{parseError}</p>}
        </div>
      )}

      {tab === 'visual' && (
        <div className="rounded-lg border border-dashed border-neutral-300 bg-neutral-50 p-8 text-center">
          <p className="text-sm text-neutral-500">
            Visual editor coming soon. Use the JSON tab for now.
          </p>
        </div>
      )}

      {/* Preview panel */}
      <div className="rounded-xl border border-neutral-200 bg-white p-4 space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
          Live preview
        </h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
              Base salary
            </label>
            <input
              type="number"
              min={0}
              value={baseSalary}
              onChange={(e) => setBaseSalary(Number(e.target.value))}
              className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
              Dependents
            </label>
            <input
              type="number"
              min={0}
              value={dependents}
              onChange={(e) => setDependents(Number(e.target.value))}
              className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
              {t('taxAllowanceStatus')}
            </label>
            <input
              type="text"
              value={ptkpStatus}
              onChange={(e) => setPtkpStatus(e.target.value)}
              placeholder="TK/0"
              className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
              Region code
            </label>
            <input
              type="text"
              value={regionCode}
              onChange={(e) => setRegionCode(e.target.value)}
              placeholder="I, II, III, IV (VN) or blank (ID)"
              className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
            />
          </div>
        </div>
        <button
          type="button"
          onClick={runPreview}
          disabled={previewLoading || !!parseError}
          className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-40 enabled:hover:bg-green-800"
        >
          {previewLoading ? 'Running…' : 'Run preview'}
        </button>
        {previewResult && (
          <div
            className={[
              'rounded-lg border px-3 py-2 text-sm',
              previewResult.error
                ? 'border-danger-border bg-danger-bg text-danger'
                : 'border-success-border bg-success-bg text-success',
            ].join(' ')}
          >
            {previewResult.error
              ? `Error: ${previewResult.error}`
              : `Result: ${previewResult.result?.toLocaleString()}`}
          </div>
        )}
      </div>
    </div>
  );
}
