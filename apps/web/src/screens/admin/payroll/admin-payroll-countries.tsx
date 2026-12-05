import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, Plus, Pencil, Check, X } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage } from '@/lib/errors';

interface Country {
  code: string;
  name: string;
  currency: string;
  fiscalYearStart: string;
  defaultProbationDays: number;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

interface ListResponse {
  countries: Country[];
}

export function AdminPayrollCountries() {
  const t = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const listQ = useQuery({
    queryKey: ['admin', 'payroll', 'countries'],
    queryFn: () => apiFetch<ListResponse>('/admin/payroll/countries'),
  });

  const [creating, setCreating] = useState(false);
  const [editingCode, setEditingCode] = useState<string | null>(null);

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
            {t('payrollCountries')}
          </h1>
          <p className="text-sm text-neutral-500">{t('payrollCountriesHint')}</p>
        </div>
        <button
          onClick={() => setCreating(true)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3 py-2 text-sm font-semibold text-white hover:bg-green-800"
        >
          <Plus size={16} /> New country
        </button>
      </div>

      {listQ.isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}
      {listQ.error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {getUserMessage(listQ.error, t)}
        </p>
      )}

      {creating && (
        <CreateForm
          onDone={async () => {
            await qc.invalidateQueries({ queryKey: ['admin', 'payroll', 'countries'] });
            setCreating(false);
          }}
          onCancel={() => setCreating(false)}
        />
      )}

      <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-neutral-100 bg-neutral-50">
              <th className="px-4 py-2.5 text-left text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                Code
              </th>
              <th className="px-4 py-2.5 text-left text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                Name
              </th>
              <th className="px-4 py-2.5 text-left text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                Currency
              </th>
              <th className="px-4 py-2.5 text-left text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                Fiscal year start
              </th>
              <th className="px-4 py-2.5 text-left text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                Probation (days)
              </th>
              <th className="px-4 py-2.5 text-left text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                Status
              </th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {(listQ.data?.countries ?? []).map((c) =>
              editingCode === c.code ? (
                <EditRow
                  key={c.code}
                  country={c}
                  onDone={async () => {
                    await qc.invalidateQueries({ queryKey: ['admin', 'payroll', 'countries'] });
                    setEditingCode(null);
                  }}
                  onCancel={() => setEditingCode(null)}
                />
              ) : (
                <tr key={c.code} className="hover:bg-neutral-50">
                  <td className="px-4 py-3 font-mono text-xs font-semibold text-green-700">
                    {c.code}
                  </td>
                  <td className="px-4 py-3 font-semibold text-neutral-800">{c.name}</td>
                  <td className="px-4 py-3 text-neutral-600">{c.currency}</td>
                  <td className="px-4 py-3 text-neutral-600">{c.fiscalYearStart}</td>
                  <td className="px-4 py-3 text-neutral-600">{c.defaultProbationDays}</td>
                  <td className="px-4 py-3">
                    {c.active ? (
                      <span className="rounded-full bg-success-bg px-2 py-0.5 text-[10px] font-semibold text-success">
                        ACTIVE
                      </span>
                    ) : (
                      <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[10px] font-semibold text-neutral-600">
                        OFF
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <button
                      onClick={() => setEditingCode(c.code)}
                      className="flex h-8 w-8 items-center justify-center rounded-lg border border-neutral-200 text-neutral-600 hover:bg-neutral-100"
                    >
                      <Pencil size={14} />
                    </button>
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
        {(listQ.data?.countries ?? []).length === 0 && !listQ.isLoading && (
          <p className="px-4 py-6 text-center text-sm text-neutral-500">{t('noCountriesYet')}</p>
        )}
      </div>
    </div>
  );
}

function CreateForm({ onDone, onCancel }: { onDone: () => Promise<void>; onCancel: () => void }) {
  const t = useT();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [currency, setCurrency] = useState('');
  const [fiscalYearStart, setFiscalYearStart] = useState('01-01');
  const [defaultProbationDays, setDefaultProbationDays] = useState(90);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      await apiFetch('/admin/payroll/countries', {
        method: 'POST',
        body: JSON.stringify({ code, name, currency, fiscalYearStart, defaultProbationDays }),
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
      <h2 className="text-sm font-semibold text-green-700">New country</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            Code (e.g. ID, VN)
          </label>
          <input
            required
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            maxLength={10}
            className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            Name
          </label>
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={120}
            className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            Currency (e.g. IDR, VND)
          </label>
          <input
            required
            value={currency}
            onChange={(e) => setCurrency(e.target.value.toUpperCase())}
            maxLength={10}
            className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            Fiscal year start (MM-DD)
          </label>
          <input
            value={fiscalYearStart}
            onChange={(e) => setFiscalYearStart(e.target.value)}
            maxLength={5}
            placeholder="01-01"
            className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            Default probation (days)
          </label>
          <input
            type="number"
            min={0}
            max={365}
            value={defaultProbationDays}
            onChange={(e) => setDefaultProbationDays(Number(e.target.value))}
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
          <Check size={12} /> {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </form>
  );
}

function EditRow({
  country,
  onDone,
  onCancel,
}: {
  country: Country;
  onDone: () => Promise<void>;
  onCancel: () => void;
}) {
  const t = useT();
  const [name, setName] = useState(country.name);
  const [currency, setCurrency] = useState(country.currency);
  const [defaultProbationDays, setDefaultProbationDays] = useState(country.defaultProbationDays);
  const [active, setActive] = useState(country.active);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setError(null);
    setSaving(true);
    try {
      await apiFetch(`/admin/payroll/countries/${country.code}`, {
        method: 'PATCH',
        body: JSON.stringify({ name, currency, active, defaultProbationDays }),
      });
      await onDone();
    } catch (err) {
      setError(getUserMessage(err, t, t('errorSaveFailed')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <tr className="bg-green-50">
      <td className="px-4 py-2 font-mono text-xs font-semibold text-green-700">{country.code}</td>
      <td className="px-4 py-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="h-8 w-full rounded border border-neutral-200 bg-white px-2 text-sm outline-none"
        />
        {error && <p className="text-[10px] text-danger">{error}</p>}
      </td>
      <td className="px-4 py-2">
        <input
          value={currency}
          onChange={(e) => setCurrency(e.target.value.toUpperCase())}
          className="h-8 w-24 rounded border border-neutral-200 bg-white px-2 text-sm outline-none"
        />
      </td>
      <td className="px-4 py-2 text-xs text-neutral-500">{country.fiscalYearStart}</td>
      <td className="px-4 py-2">
        <input
          type="number"
          min={0}
          max={365}
          value={defaultProbationDays}
          onChange={(e) => setDefaultProbationDays(Number(e.target.value))}
          className="h-8 w-20 rounded border border-neutral-200 bg-white px-2 text-sm outline-none"
        />
      </td>
      <td className="px-4 py-2">
        <label className="flex items-center gap-1.5 text-xs text-green-700">
          <input
            type="checkbox"
            checked={active}
            onChange={(e) => setActive(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-neutral-300"
          />
          Active
        </label>
      </td>
      <td className="px-4 py-2">
        <div className="flex gap-1">
          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            className="flex h-7 w-7 items-center justify-center rounded border border-neutral-200 text-neutral-500 hover:bg-neutral-100"
          >
            <X size={12} />
          </button>
          <button
            type="button"
            onClick={save}
            disabled={saving}
            className="flex h-7 w-7 items-center justify-center rounded border border-green-600 bg-green-700 text-white hover:bg-green-800 disabled:opacity-40"
          >
            <Check size={12} />
          </button>
        </div>
      </td>
    </tr>
  );
}
