import { useMemo, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { CalendarDays, Check, ChevronLeft, Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { SUPPORTED_CURRENCIES } from '@/lib/currency';
import { getUserMessage } from '@/lib/errors';
import { useT } from '@/providers/ui-prefs';

interface ExchangeRate {
  id: string;
  fromCurrency: string;
  toCurrency: string;
  rate: string | number;
  effectiveDate: string;
  source?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

interface ExchangeRateListResponse {
  exchangeRates?: ExchangeRate[];
  rates?: ExchangeRate[];
}

const todayDateKey = () => new Date().toISOString().slice(0, 10);

const EMPTY_RATE: ExchangeRate = {
  id: 'new',
  fromCurrency: 'USD',
  toCurrency: 'IDR',
  rate: '',
  effectiveDate: todayDateKey(),
  source: 'manual',
};

function buildExchangeRatesPath(effectiveDate: string): string {
  const params = new URLSearchParams();
  if (effectiveDate) params.set('effectiveDate', effectiveDate);
  const query = params.toString();
  return query ? `/admin/exchange-rates?${query}` : '/admin/exchange-rates';
}

export function AdminExchangeRates() {
  const t = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [effectiveDateFilter, setEffectiveDateFilter] = useState<string>('');

  const listQ = useQuery({
    queryKey: ['admin', 'exchangeRates', { effectiveDate: effectiveDateFilter }],
    queryFn: () => apiFetch<ExchangeRateListResponse>(buildExchangeRatesPath(effectiveDateFilter)),
  });

  const allRatesQ = useQuery({
    queryKey: ['admin', 'exchangeRates', 'all'],
    queryFn: () => apiFetch<ExchangeRateListResponse>('/admin/exchange-rates'),
  });

  const rates = listQ.data?.exchangeRates ?? listQ.data?.rates ?? [];
  const allRates = allRatesQ.data?.exchangeRates ?? allRatesQ.data?.rates ?? [];

  const availableDates = useMemo(() => {
    const seen = new Set<string>();
    for (const r of allRates) {
      if (r.effectiveDate) seen.add(r.effectiveDate);
    }
    return Array.from(seen).sort().reverse();
  }, [allRates]);

  const invalidate = () => qc.invalidateQueries({ queryKey: ['admin', 'exchangeRates'] });

  async function removeRate(rate: ExchangeRate) {
    if (
      !window.confirm(
        `Delete ${rate.fromCurrency} → ${rate.toCurrency} rate for ${rate.effectiveDate}?`,
      )
    ) {
      return;
    }
    setActionError(null);
    try {
      await apiFetch(`/admin/exchange-rates/${rate.id}`, { method: 'DELETE' });
      await invalidate();
    } catch (err) {
      setActionError(getUserMessage(err, t, 'Failed to delete exchange rate'));
    }
  }

  async function syncRates() {
    setActionError(null);
    setSyncing(true);
    try {
      await apiFetch('/admin/exchange-rates/sync', {
        method: 'POST',
        body: effectiveDateFilter ? JSON.stringify({ asOfDate: effectiveDateFilter }) : undefined,
      });
      await invalidate();
    } catch (err) {
      setActionError(getUserMessage(err, t, 'Failed to sync exchange rates'));
    } finally {
      setSyncing(false);
    }
  }

  async function fetchPairRate(body: Record<string, unknown>): Promise<number> {
    const response = await apiFetch<{ rate: number }>('/admin/exchange-rates/fetch', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    return response.rate;
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            onClick={() => navigate({ to: '/profile' })}
            className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-neutral-100"
            aria-label={t('back')}
          >
            <ChevronLeft size={20} />
          </button>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-green-700">Exchange rates</h1>
            <p className="text-sm text-neutral-500">
              Manage manual forex rates used for reimbursement and travel conversion.
            </p>
          </div>
        </div>
        <div className="flex shrink-0 gap-2">
          <button
            onClick={syncRates}
            disabled={syncing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm font-semibold text-neutral-700 disabled:opacity-40 enabled:hover:bg-neutral-50"
          >
            <RefreshCw size={15} className={syncing ? 'animate-spin' : ''} />
            {syncing ? 'Syncing…' : 'Sync'}
          </button>
          <button
            onClick={() => {
              setAdding(true);
              setEditingId(null);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3 py-2 text-sm font-semibold text-white hover:bg-green-800"
          >
            <Plus size={15} /> Add rate
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <label className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
              <CalendarDays size={13} /> Effective date
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="date"
                value={effectiveDateFilter}
                onChange={(e) => {
                  setEffectiveDateFilter(e.target.value);
                  setEditingId(null);
                }}
                className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none sm:w-56"
              />
              <button
                type="button"
                onClick={() => {
                  setEffectiveDateFilter(todayDateKey());
                  setEditingId(null);
                }}
                className="h-10 rounded-lg border border-neutral-200 bg-white px-3 text-sm font-semibold text-neutral-700 hover:bg-neutral-50"
              >
                Today
              </button>
              {effectiveDateFilter && (
                <button
                  type="button"
                  onClick={() => {
                    setEffectiveDateFilter('');
                    setEditingId(null);
                  }}
                  className="h-10 rounded-lg border border-neutral-200 bg-white px-3 text-sm font-semibold text-neutral-700 hover:bg-neutral-50"
                >
                  Clear
                </button>
              )}
            </div>
          </div>
          <p className="text-sm text-neutral-500">
            {effectiveDateFilter
              ? `Showing ${rates.length} rate${rates.length === 1 ? '' : 's'} for ${effectiveDateFilter}.`
              : `Showing all ${rates.length} exchange rate${rates.length === 1 ? '' : 's'}.`}
          </p>
        </div>
        {availableDates.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2 border-t border-neutral-100 pt-3">
            {availableDates.slice(0, 12).map((date) => (
              <button
                key={date}
                type="button"
                onClick={() => {
                  setEffectiveDateFilter(date);
                  setEditingId(null);
                }}
                className={`rounded-full border px-3 py-1 text-xs font-semibold ${
                  effectiveDateFilter === date
                    ? 'border-green-700 bg-green-50 text-green-700'
                    : 'border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-50'
                }`}
              >
                {date}
              </button>
            ))}
          </div>
        )}
      </div>

      {listQ.isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}
      {(listQ.error || actionError) && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {actionError ?? getUserMessage(listQ.error, t)}
        </p>
      )}

      {adding && (
        <ExchangeRateForm
          initial={EMPTY_RATE}
          allowFetchAndSave
          onCancel={() => setAdding(false)}
          onFetchRate={fetchPairRate}
          onFetchAndSave={async (body) => {
            await apiFetch('/admin/exchange-rates/fetch-and-save', {
              method: 'POST',
              body: JSON.stringify(body),
            });
            await invalidate();
            setAdding(false);
          }}
          onSave={async (body) => {
            await apiFetch('/admin/exchange-rates', {
              method: 'POST',
              body: JSON.stringify(body),
            });
            await invalidate();
            setAdding(false);
          }}
        />
      )}

      <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-neutral-50 text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
            <tr>
              <th className="px-4 py-2.5 text-left">Pair</th>
              <th className="px-4 py-2.5 text-right">Rate</th>
              <th className="px-4 py-2.5 text-left">Effective date</th>
              <th className="px-4 py-2.5 text-left">Source</th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {rates.map((r) =>
              editingId === r.id ? (
                <tr key={r.id} className="border-t border-neutral-100">
                  <td colSpan={5} className="p-4">
                    <ExchangeRateForm
                      initial={r}
                      onCancel={() => setEditingId(null)}
                      onSave={async (body) => {
                        await apiFetch(`/admin/exchange-rates/${r.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify(body),
                        });
                        await invalidate();
                        setEditingId(null);
                      }}
                    />
                  </td>
                </tr>
              ) : (
                <tr key={r.id} className="border-t border-neutral-100">
                  <td className="px-4 py-3 font-semibold text-green-700">
                    {r.fromCurrency} → {r.toCurrency}
                  </td>
                  <td className="px-4 py-3 text-right font-mono font-bold text-green-700">
                    {formatRate(r.rate)}
                  </td>
                  <td className="px-4 py-3 text-neutral-600">{r.effectiveDate}</td>
                  <td className="px-4 py-3">
                    <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-neutral-600">
                      {r.source ?? 'manual'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex gap-2">
                      <button
                        onClick={() => {
                          setEditingId(r.id);
                          setAdding(false);
                        }}
                        className="rounded border border-neutral-200 p-1.5 text-neutral-600 hover:bg-neutral-50"
                        aria-label={t('edit')}
                      >
                        <Pencil size={14} />
                      </button>
                      <button
                        onClick={() => removeRate(r)}
                        className="rounded border border-danger-border p-1.5 text-danger hover:bg-danger-bg"
                        aria-label="Delete"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              ),
            )}
            {rates.length === 0 && !listQ.isLoading && (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-sm text-neutral-500">
                  {effectiveDateFilter
                    ? `No exchange rates found for ${effectiveDateFilter}.`
                    : 'No exchange rates configured.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ExchangeRateForm({
  initial,
  onSave,
  onCancel,
  allowFetchAndSave = false,
  onFetchRate,
  onFetchAndSave,
}: {
  initial: ExchangeRate;
  onSave: (body: Record<string, unknown>) => Promise<void>;
  onCancel: () => void;
  allowFetchAndSave?: boolean;
  onFetchRate?: (body: Record<string, unknown>) => Promise<number>;
  onFetchAndSave?: (body: Record<string, unknown>) => Promise<void>;
}) {
  const t = useT();
  const [fromCurrency, setFromCurrency] = useState(initial.fromCurrency);
  const [toCurrency, setToCurrency] = useState(initial.toCurrency);
  const [rate, setRate] = useState(String(initial.rate));
  const [effectiveDate, setEffectiveDate] = useState(initial.effectiveDate);
  const [saving, setSaving] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const buildBody = (): Record<string, unknown> => ({
    fromCurrency,
    toCurrency,
    asOfDate: effectiveDate,
    effectiveDate,
  });

  const handleFetchRate = async () => {
    if (!onFetchRate) return;
    setError(null);
    if (fromCurrency === toCurrency) {
      setError('Source and target currencies must be different');
      return;
    }
    setFetching(true);
    try {
      const fetched = await onFetchRate(buildBody());
      setRate(String(fetched));
    } catch (err) {
      setError(getUserMessage(err, t, 'Failed to fetch rate from OpenExchangeRates'));
    } finally {
      setFetching(false);
    }
  };

  const handleFetchAndSave = async () => {
    if (!onFetchAndSave) return;
    setError(null);
    if (fromCurrency === toCurrency) {
      setError('Source and target currencies must be different');
      return;
    }
    setSaving(true);
    try {
      await onFetchAndSave(buildBody());
    } catch (err) {
      setError(getUserMessage(err, t, 'Failed to fetch and save rate'));
    } finally {
      setSaving(false);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const n = Number(rate);
    if (!Number.isFinite(n) || n <= 0) {
      setError('Rate must be a positive number');
      return;
    }
    if (fromCurrency === toCurrency) {
      setError('Source and target currencies must be different');
      return;
    }
    setSaving(true);
    try {
      await onSave({ fromCurrency, toCurrency, rate: n, effectiveDate });
    } catch (err) {
      setError(getUserMessage(err, t, t('errorSaveFailed')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="rounded-xl border border-neutral-200 bg-neutral-50 p-4">
      <p className="mb-3 text-sm font-semibold text-green-700">
        {initial.id === 'new'
          ? 'Add exchange rate'
          : `Edit ${initial.fromCurrency} → ${initial.toCurrency}`}
      </p>
      <div className="grid gap-3 md:grid-cols-4">
        <CurrencySelect label="From" value={fromCurrency} onChange={setFromCurrency} />
        <CurrencySelect label="To" value={toCurrency} onChange={setToCurrency} />
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            Rate
          </label>
          <input
            inputMode="decimal"
            required
            value={rate}
            onChange={(e) => setRate(e.target.value.replace(/[^0-9.]/g, ''))}
            className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
            placeholder="15500"
          />
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            Effective date
          </label>
          <input
            type="date"
            required
            value={effectiveDate}
            onChange={(e) => setEffectiveDate(e.target.value)}
            className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
        </div>
      </div>
      {error && (
        <p className="mt-3 rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {error}
        </p>
      )}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        {onFetchRate && (
          <button
            type="button"
            onClick={handleFetchRate}
            disabled={saving || fetching}
            className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm font-semibold text-neutral-700 disabled:opacity-40 enabled:hover:bg-neutral-50"
          >
            <RefreshCw size={14} className={fetching ? 'animate-spin' : ''} />
            {fetching ? 'Fetching…' : 'Fetch from OXR'}
          </button>
        )}
        {allowFetchAndSave && onFetchAndSave && (
          <button
            type="button"
            onClick={handleFetchAndSave}
            disabled={saving || fetching}
            className="inline-flex items-center gap-1.5 rounded-lg border border-success-border bg-success-bg px-3 py-2 text-sm font-semibold text-success-strong disabled:opacity-40 enabled:hover:bg-success-bg"
          >
            <Check size={14} /> {saving ? 'Saving…' : 'Fetch & save'}
          </button>
        )}
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-4 py-2 text-sm font-semibold hover:bg-neutral-50"
        >
          <X size={14} /> Cancel
        </button>
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40 enabled:hover:bg-green-800"
        >
          <Check size={14} /> {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </form>
  );
}

function CurrencySelect({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div>
      <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
        {label}
      </label>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
      >
        {SUPPORTED_CURRENCIES.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
    </div>
  );
}

function formatRate(rate: string | number): string {
  const n = Number(rate);
  if (!Number.isFinite(n)) return String(rate);
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 8 }).format(n);
}
