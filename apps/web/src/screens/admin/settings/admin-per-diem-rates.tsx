import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, Pencil, X, Check } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { SUPPORTED_CURRENCIES, formatAmount } from '@/lib/currency';
import { getUserMessage } from '@/lib/errors';

interface Rate {
  id: string;
  kind: string;
  amount: number;
  currency: string;
  active: boolean;
}

const KIND_LABEL: Record<string, string> = {
  domestic_daily: 'Domestic per-diem (per day)',
  international_daily: 'International per-diem (per day)',
  vehicle_km: 'Personal vehicle (per km)',
};

export function AdminPerDiemRates() {
  const t = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const listQ = useQuery({
    queryKey: ['admin', 'perDiemRates'],
    queryFn: () => apiFetch<{ rates: Rate[] }>('/admin/per-diem-rates'),
  });

  const [editingId, setEditingId] = useState<string | null>(null);
  const rates = listQ.data?.rates ?? [];

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate({ to: '/profile' })}
          className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-neutral-100"
          aria-label={t('back')}
        >
          <ChevronLeft size={20} />
        </button>
        <div>
          <h1 className="text-xl font-bold tracking-tight text-green-700">{t('perDiemRates')}</h1>
          <p className="text-sm text-neutral-500">{t('perDiemRatesHint')}</p>
        </div>
      </div>

      {listQ.isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}
      {listQ.error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {getUserMessage(listQ.error, t)}
        </p>
      )}

      <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-neutral-50 text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
            <tr>
              <th className="px-4 py-2.5 text-left">Kind</th>
              <th className="px-4 py-2.5 text-right">Rate</th>
              <th className="px-4 py-2.5 text-right">{t('status')}</th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {rates.map((r) =>
              editingId === r.id ? (
                <tr key={r.id} className="border-t border-neutral-100">
                  <td colSpan={4} className="p-4">
                    <RateForm
                      initial={r}
                      onCancel={() => setEditingId(null)}
                      onSave={async (body) => {
                        await apiFetch(`/admin/per-diem-rates/${r.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify(body),
                        });
                        await qc.invalidateQueries({ queryKey: ['admin', 'perDiemRates'] });
                        setEditingId(null);
                      }}
                    />
                  </td>
                </tr>
              ) : (
                <tr key={r.id} className="border-t border-neutral-100">
                  <td className="px-4 py-3 font-medium text-green-700">
                    {KIND_LABEL[r.kind] ?? r.kind}
                  </td>
                  <td className="px-4 py-3 text-right font-bold text-green-700">
                    {formatAmount(r.amount, r.currency)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {r.active ? (
                      <span className="rounded-full bg-success-bg px-2 py-0.5 text-[10px] font-semibold text-success">
                        ACTIVE
                      </span>
                    ) : (
                      <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[10px] font-semibold text-neutral-600">
                        INACTIVE
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      onClick={() => setEditingId(r.id)}
                      className="rounded border border-neutral-200 p-1.5 text-neutral-600 hover:bg-neutral-50"
                      aria-label={t('edit')}
                    >
                      <Pencil size={14} />
                    </button>
                  </td>
                </tr>
              ),
            )}
            {rates.length === 0 && !listQ.isLoading && (
              <tr>
                <td colSpan={4} className="px-4 py-8 text-center text-sm text-neutral-500">
                  No rates configured.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function RateForm({
  initial,
  onSave,
  onCancel,
}: {
  initial: Rate;
  onSave: (body: Record<string, unknown>) => Promise<void>;
  onCancel: () => void;
}) {
  const t = useT();
  const [amount, setAmount] = useState(String(initial.amount));
  const [currency, setCurrency] = useState(initial.currency);
  const [active, setActive] = useState(initial.active);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const n = Number(amount);
    if (!Number.isFinite(n) || n < 0) {
      setError('Amount must be a non-negative number');
      return;
    }
    setSaving(true);
    try {
      await onSave({ amount: n, currency, active });
    } catch (err) {
      setError(getUserMessage(err, t, t('errorSaveFailed')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="rounded-xl border border-neutral-200 bg-neutral-50 p-4">
      <p className="mb-3 text-sm font-semibold text-green-700">
        {KIND_LABEL[initial.kind] ?? initial.kind}
      </p>
      <div className="grid gap-3 md:grid-cols-3">
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            Amount
          </label>
          <input
            inputMode="numeric"
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))}
            className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            Currency
          </label>
          <select
            value={currency}
            onChange={(e) => setCurrency(e.target.value)}
            className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          >
            {SUPPORTED_CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-end">
          <label className="flex items-center gap-2 text-sm text-green-700">
            <input
              type="checkbox"
              checked={active}
              onChange={(e) => setActive(e.target.checked)}
              className="h-4 w-4 rounded border-neutral-300"
            />
            Active
          </label>
        </div>
      </div>
      {error && (
        <p className="mt-3 rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {error}
        </p>
      )}
      <div className="mt-4 flex justify-end gap-2">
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
