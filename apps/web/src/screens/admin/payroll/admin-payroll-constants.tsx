import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, Plus, Clock, X, Check } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage } from '@/lib/errors';

interface Country {
  code: string;
  name: string;
  currency: string;
  active: boolean;
}
interface Constant {
  id: string;
  countryCode: string;
  key: string;
  value: string;
  effectiveFrom: string;
  note: string | null;
  createdAt: string;
}

export function AdminPayrollConstants() {
  const t = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const countriesQ = useQuery({
    queryKey: ['admin', 'payroll', 'countries'],
    queryFn: () => apiFetch<{ countries: Country[] }>('/admin/payroll/countries'),
  });

  const [country, setCountry] = useState('');
  const [creating, setCreating] = useState(false);
  const [historyKey, setHistoryKey] = useState<string | null>(null);

  const constantsQ = useQuery({
    queryKey: ['admin', 'payroll', 'constants', country],
    queryFn: () =>
      apiFetch<{ constants: Constant[] }>(`/admin/payroll/constants?country=${country}`),
    enabled: !!country,
  });

  const historyQ = useQuery({
    queryKey: ['admin', 'payroll', 'constants', 'history', country, historyKey],
    queryFn: () =>
      apiFetch<{ rows: Constant[] }>(
        `/admin/payroll/constants/history?country=${country}&key=${encodeURIComponent(historyKey!)}`,
      ),
    enabled: !!country && !!historyKey,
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
          <h1 className="text-xl font-bold tracking-tight text-green-700">
            {t('payrollConstants')}
          </h1>
          <p className="text-sm text-neutral-500">{t('payrollConstantsHint')}</p>
        </div>
        {country && (
          <button
            onClick={() => setCreating(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3 py-2 text-sm font-semibold text-white hover:bg-green-800"
          >
            <Plus size={16} /> New constant value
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
            setHistoryKey(null);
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

      {creating && country && (
        <CreateConstantForm
          countryCode={country}
          onDone={async () => {
            await qc.invalidateQueries({ queryKey: ['admin', 'payroll', 'constants', country] });
            setCreating(false);
          }}
          onCancel={() => setCreating(false)}
        />
      )}

      {country && (
        <div className="grid gap-5 lg:grid-cols-2">
          {/* Latest constants table */}
          <div className="space-y-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
              Latest values
            </h2>
            {constantsQ.isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}
            {constantsQ.error && (
              <p className="text-xs text-danger">{getUserMessage(constantsQ.error, t)}</p>
            )}
            <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-neutral-100 bg-neutral-50">
                    <th className="px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                      Key
                    </th>
                    <th className="px-3 py-2 text-right text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                      Value
                    </th>
                    <th className="px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                      Effective from
                    </th>
                    <th className="px-3 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {(constantsQ.data?.constants ?? []).map((c) => (
                    <tr key={c.id} className="hover:bg-neutral-50">
                      <td className="px-3 py-2 font-mono text-xs text-green-700">{c.key}</td>
                      <td className="px-3 py-2 text-right font-semibold text-neutral-800">
                        {Number(c.value).toLocaleString()}
                      </td>
                      <td className="px-3 py-2 text-xs text-neutral-500">{c.effectiveFrom}</td>
                      <td className="px-3 py-2">
                        <button
                          onClick={() => setHistoryKey(c.key === historyKey ? null : c.key)}
                          className={[
                            'flex h-7 w-7 items-center justify-center rounded-lg border text-neutral-500 hover:bg-neutral-100',
                            historyKey === c.key
                              ? 'border-green-400 bg-green-50 text-green-700'
                              : 'border-neutral-200',
                          ].join(' ')}
                          title="View history"
                        >
                          <Clock size={12} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {(constantsQ.data?.constants ?? []).length === 0 && !constantsQ.isLoading && (
                <p className="px-4 py-6 text-center text-sm text-neutral-500">
                  {t('noConstantsYet')}
                </p>
              )}
            </div>
          </div>

          {/* History panel */}
          {historyKey && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
                  History: <span className="font-mono text-green-700">{historyKey}</span>
                </h2>
                <button
                  onClick={() => setHistoryKey(null)}
                  className="text-neutral-400 hover:text-neutral-600"
                >
                  <X size={14} />
                </button>
              </div>
              {historyQ.isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}
              <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-neutral-100 bg-neutral-50">
                      <th className="px-3 py-2 text-right text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                        Value
                      </th>
                      <th className="px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                        Effective from
                      </th>
                      <th className="px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                        Note
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {(historyQ.data?.rows ?? []).map((r) => (
                      <tr key={r.id}>
                        <td className="px-3 py-2 text-right font-semibold text-neutral-800">
                          {Number(r.value).toLocaleString()}
                        </td>
                        <td className="px-3 py-2 text-xs text-neutral-500">{r.effectiveFrom}</td>
                        <td className="px-3 py-2 text-xs text-neutral-400">{r.note ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function CreateConstantForm({
  countryCode,
  onDone,
  onCancel,
}: {
  countryCode: string;
  onDone: () => Promise<void>;
  onCancel: () => void;
}) {
  const t = useT();
  const [key, setKey] = useState('');
  const [value, setValue] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState(new Date().toISOString().slice(0, 10));
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      await apiFetch('/admin/payroll/constants', {
        method: 'POST',
        body: JSON.stringify({
          countryCode,
          key,
          value: Number(value),
          effectiveFrom,
          note: note.trim() || undefined,
        }),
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
      <h2 className="text-sm font-semibold text-green-700">New constant value</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            Key
          </label>
          <input
            required
            value={key}
            onChange={(e) => setKey(e.target.value)}
            maxLength={120}
            placeholder="e.g. ptkp_tk0"
            className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm font-mono outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            Value
          </label>
          <input
            required
            type="number"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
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
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            Note (optional)
          </label>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={500}
            className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
        </div>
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
          <Check size={12} /> {saving ? 'Saving…' : 'Append'}
        </button>
      </div>
    </form>
  );
}
