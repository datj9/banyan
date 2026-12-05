import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, Plus, Trash2, X, Check, History } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage } from '@/lib/errors';

interface Country {
  code: string;
  name: string;
}
interface BracketRow {
  threshold: number;
  rate: number;
}
interface Bracket {
  id: string;
  code: string;
  countryCode: string;
  kind: 'marginal' | 'flat';
  effectiveFrom: string;
  rows: BracketRow[];
  createdAt: string;
}

function computeFlat(rows: BracketRow[], value: number): number {
  const sorted = [...rows].sort((a, b) => b.threshold - a.threshold);
  const match = sorted.find((r) => value >= r.threshold);
  return match ? value * match.rate : 0;
}

function computeMarginal(rows: BracketRow[], value: number): number {
  if (rows.length === 0) return 0;
  const sorted = [...rows].sort((a, b) => a.threshold - b.threshold);
  let tax = 0;
  for (let i = 0; i < sorted.length; i++) {
    const low = sorted[i]!.threshold;
    const high = sorted[i + 1]?.threshold ?? Infinity;
    const taxable = Math.min(value, high) - low;
    if (taxable <= 0) break;
    tax += taxable * sorted[i]!.rate;
  }
  return tax;
}

export function AdminPayrollBrackets() {
  const t = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const countriesQ = useQuery({
    queryKey: ['admin', 'payroll', 'countries'],
    queryFn: () => apiFetch<{ countries: Country[] }>('/admin/payroll/countries'),
  });

  const [country, setCountry] = useState('');
  const [selectedCode, setSelectedCode] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  const bracketsQ = useQuery({
    queryKey: ['admin', 'payroll', 'brackets', country],
    queryFn: () => apiFetch<{ brackets: Bracket[] }>(`/admin/payroll/brackets?country=${country}`),
    enabled: !!country,
  });

  const selectedBracket = bracketsQ.data?.brackets.find((b) => b.code === selectedCode);

  const historyQ = useQuery({
    queryKey: ['admin', 'payroll', 'brackets', 'history', selectedCode],
    queryFn: () =>
      apiFetch<{ rows: Bracket[] }>(
        `/admin/payroll/brackets/${encodeURIComponent(selectedCode!)}/history`,
      ),
    enabled: !!selectedCode && showHistory,
  });

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate({ to: '/profile' })}
          className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-neutral-100"
          aria-label="Back"
        >
          <ChevronLeft size={20} />
        </button>
        <div className="flex-1">
          <h1 className="text-xl font-bold tracking-tight text-green-700">{t('taxBrackets')}</h1>
          <p className="text-sm text-neutral-500">{t('taxBracketsHint')}</p>
        </div>
        {country && (
          <button
            onClick={() => {
              setCreating(true);
              setSelectedCode(null);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3 py-2 text-sm font-semibold text-white hover:bg-green-800"
          >
            <Plus size={16} /> New bracket
          </button>
        )}
      </div>

      {/* Country selector */}
      <div>
        <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
          Country
        </label>
        <select
          value={country}
          onChange={(e) => {
            setCountry(e.target.value);
            setSelectedCode(null);
            setCreating(false);
          }}
          className="h-10 w-full max-w-xs rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
        >
          <option value="">— select country —</option>
          {(countriesQ.data?.countries ?? []).map((c) => (
            <option key={c.code} value={c.code}>
              {c.name} ({c.code})
            </option>
          ))}
        </select>
      </div>

      {country && (
        <div className="grid gap-5 lg:grid-cols-3">
          {/* Bracket list */}
          <div className="space-y-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
              Tables
            </h2>
            {bracketsQ.isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}
            <div className="space-y-1">
              {(bracketsQ.data?.brackets ?? []).map((b) => (
                <button
                  key={b.id}
                  onClick={() => {
                    setSelectedCode(b.code);
                    setCreating(false);
                    setShowHistory(false);
                  }}
                  className={[
                    'flex w-full items-center gap-3 rounded-xl border p-3 text-left',
                    selectedCode === b.code
                      ? 'border-green-400 bg-green-50'
                      : 'border-neutral-200 bg-white hover:bg-neutral-50',
                  ].join(' ')}
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-green-700">{b.code}</p>
                    <p className="text-[10px] text-neutral-500">
                      {b.kind} · {b.effectiveFrom}
                    </p>
                  </div>
                  <span className="text-[10px] text-neutral-400">{b.rows.length} rows</span>
                </button>
              ))}
              {(bracketsQ.data?.brackets ?? []).length === 0 && !bracketsQ.isLoading && (
                <p className="text-sm text-neutral-500">{t('noBracketsYet')}</p>
              )}
            </div>
          </div>

          {/* Detail panel */}
          <div className="lg:col-span-2 space-y-3">
            {creating && (
              <CreateBracketForm
                countryCode={country}
                onDone={async () => {
                  await qc.invalidateQueries({
                    queryKey: ['admin', 'payroll', 'brackets', country],
                  });
                  setCreating(false);
                }}
                onCancel={() => setCreating(false)}
              />
            )}

            {selectedBracket && !creating && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-semibold text-green-700">{selectedBracket.code}</h3>
                    <p className="text-xs text-neutral-500">
                      {selectedBracket.kind} · effective {selectedBracket.effectiveFrom}
                    </p>
                  </div>
                  <button
                    onClick={() => setShowHistory((v) => !v)}
                    className={[
                      'inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-semibold',
                      showHistory
                        ? 'border-green-400 bg-green-50 text-green-700'
                        : 'border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50',
                    ].join(' ')}
                  >
                    <History size={12} /> History
                  </button>
                </div>

                {showHistory ? (
                  <div className="space-y-2">
                    {historyQ.isLoading && (
                      <p className="text-sm text-neutral-500">Loading history…</p>
                    )}
                    {(historyQ.data?.rows ?? []).map((h) => (
                      <div key={h.id} className="rounded-xl border border-neutral-200 bg-white p-3">
                        <p className="mb-2 text-xs font-semibold text-neutral-600">
                          {h.effectiveFrom}
                        </p>
                        <BracketRowsTable rows={h.rows} />
                      </div>
                    ))}
                  </div>
                ) : (
                  <>
                    <BracketRowsTable rows={selectedBracket.rows} />
                    <PreviewPanel rows={selectedBracket.rows} kind={selectedBracket.kind} />
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function BracketRowsTable({ rows }: { rows: BracketRow[] }) {
  return (
    <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-neutral-100 bg-neutral-50">
            <th className="px-3 py-2 text-right text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
              Threshold
            </th>
            <th className="px-3 py-2 text-right text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
              Rate
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-100">
          {rows.map((r, i) => (
            <tr key={i}>
              <td className="px-3 py-2 text-right font-mono text-xs text-neutral-800">
                {r.threshold.toLocaleString()}
              </td>
              <td className="px-3 py-2 text-right font-mono text-xs text-neutral-800">
                {(r.rate * 100).toFixed(2)}%
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PreviewPanel({ rows, kind }: { rows: BracketRow[]; kind: 'marginal' | 'flat' }) {
  const [val, setVal] = useState('');
  const computed = val
    ? kind === 'marginal'
      ? computeMarginal(rows, Number(val))
      : computeFlat(rows, Number(val))
    : null;

  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-4 space-y-2">
      <h4 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
        Preview against value
      </h4>
      <input
        type="number"
        value={val}
        onChange={(e) => setVal(e.target.value)}
        placeholder="Enter gross amount"
        className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
      />
      {computed !== null && (
        <p className="text-sm text-neutral-800">
          Tax: <span className="font-semibold text-green-700">{computed.toLocaleString()}</span>
        </p>
      )}
    </div>
  );
}

function CreateBracketForm({
  countryCode,
  onDone,
  onCancel,
}: {
  countryCode: string;
  onDone: () => Promise<void>;
  onCancel: () => void;
}) {
  const t = useT();
  const [code, setCode] = useState('');
  const [kind, setKind] = useState<'marginal' | 'flat'>('marginal');
  const [effectiveFrom, setEffectiveFrom] = useState(new Date().toISOString().slice(0, 10));
  const [rows, setRows] = useState<BracketRow[]>([{ threshold: 0, rate: 0 }]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const addRow = () => setRows((r) => [...r, { threshold: 0, rate: 0 }]);
  const removeRow = (i: number) => setRows((r) => r.filter((_, idx) => idx !== i));
  const updateRow = (i: number, patch: Partial<BracketRow>) =>
    setRows((r) => r.map((row, idx) => (idx === i ? { ...row, ...patch } : row)));

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    // Client-side ordering validation
    for (let i = 1; i < rows.length; i++) {
      if (rows[i]!.threshold <= rows[i - 1]!.threshold) {
        setError(`Row ${i + 1} threshold must be greater than row ${i} threshold`);
        return;
      }
    }

    setSaving(true);
    try {
      await apiFetch('/admin/payroll/brackets', {
        method: 'POST',
        body: JSON.stringify({ code, countryCode, kind, effectiveFrom, rows }),
      });
      await onDone();
    } catch (err) {
      setError(getUserMessage(err, t, t('errorSaveFailed')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="rounded-xl border border-green-200 bg-green-50 p-4 space-y-3">
      <h2 className="text-sm font-semibold text-green-700">New bracket table</h2>
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            Code
          </label>
          <input
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
            maxLength={80}
            placeholder="e.g. id_ter_a_2024"
            className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm font-mono outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            Kind
          </label>
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as 'marginal' | 'flat')}
            className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          >
            <option value="marginal">Marginal</option>
            <option value="flat">Flat</option>
          </select>
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            Effective from
          </label>
          <input
            required
            type="date"
            value={effectiveFrom}
            onChange={(e) => setEffectiveFrom(e.target.value)}
            className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
        </div>
      </div>

      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <label className="text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            Rows (sorted asc by threshold)
          </label>
          <button
            type="button"
            onClick={addRow}
            className="inline-flex items-center gap-1 rounded border border-neutral-200 bg-white px-2 py-1 text-[10px] font-semibold text-neutral-700 hover:bg-neutral-50"
          >
            <Plus size={10} /> Add row
          </button>
        </div>
        {rows.map((row, i) => (
          <div key={i} className="flex gap-2 items-center">
            <input
              type="number"
              value={row.threshold}
              onChange={(e) => updateRow(i, { threshold: Number(e.target.value) })}
              placeholder="Threshold"
              className="h-8 w-full rounded border border-neutral-200 bg-white px-2 text-sm outline-none"
            />
            <input
              type="number"
              step="0.0001"
              value={row.rate}
              onChange={(e) => updateRow(i, { rate: Number(e.target.value) })}
              placeholder="Rate (0.05 = 5%)"
              className="h-8 w-full rounded border border-neutral-200 bg-white px-2 text-sm outline-none"
            />
            {rows.length > 1 && (
              <button
                type="button"
                onClick={() => removeRow(i)}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-danger-border text-danger hover:bg-danger-bg"
              >
                <Trash2 size={12} />
              </button>
            )}
          </div>
        ))}
      </div>

      {error && <p className="text-xs text-danger">{error}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-xs font-semibold hover:bg-neutral-50"
        >
          <X size={12} /> Cancel
        </button>
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-1 rounded-lg bg-green-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40 enabled:hover:bg-green-800"
        >
          <Check size={12} /> {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </form>
  );
}
