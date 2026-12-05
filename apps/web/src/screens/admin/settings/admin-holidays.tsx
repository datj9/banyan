import { useMemo, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, Plus, Trash2, X, Check } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage } from '@/lib/errors';

interface Country {
  code: string;
  name: string;
  active: boolean;
}

interface Holiday {
  id: string;
  countryCode: string;
  date: string;
  name: string;
  createdAt: string;
}

interface ListResponse {
  holidays: Holiday[];
}

interface CountryListResponse {
  countries: Country[];
}

const currentYear = () => new Date().getUTCFullYear();

export function AdminHolidays() {
  const t = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [country, setCountry] = useState('');
  const [year, setYear] = useState<string>(String(currentYear()));
  const [creating, setCreating] = useState(false);
  const [createStartDate, setCreateStartDate] = useState('');
  const [createEndDate, setCreateEndDate] = useState('');
  const [createName, setCreateName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const countriesQ = useQuery({
    queryKey: ['admin', 'payroll', 'countries'],
    queryFn: () => apiFetch<CountryListResponse>('/admin/payroll/countries'),
  });

  const listKey = ['admin', 'public-holidays', country, year] as const;
  const listQ = useQuery({
    queryKey: listKey,
    queryFn: () => {
      const params = new URLSearchParams();
      if (country) params.set('country', country);
      if (year) params.set('year', year);
      const qs = params.toString();
      return apiFetch<ListResponse>(`/admin/public-holidays${qs ? `?${qs}` : ''}`);
    },
  });

  const yearOptions = useMemo(() => {
    const base = currentYear();
    return [base - 1, base, base + 1, base + 2];
  }, []);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!country) {
      setError(t('publicHolidaysCountry'));
      return;
    }
    if (createEndDate && createEndDate < createStartDate) {
      setError(t('publicHolidaysEndBeforeStart'));
      return;
    }
    const payload: Record<string, string> = {
      countryCode: country,
      date: createStartDate,
      name: createName,
    };
    if (createEndDate) payload.endDate = createEndDate;
    setSaving(true);
    try {
      await apiFetch('/admin/public-holidays', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setCreateStartDate('');
      setCreateEndDate('');
      setCreateName('');
      setCreating(false);
      await qc.invalidateQueries({ queryKey: ['admin', 'public-holidays'] });
    } catch (err) {
      setError(getUserMessage(err, t));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    setError(null);
    setSaving(true);
    try {
      await apiFetch(`/admin/public-holidays/${id}`, { method: 'DELETE' });
      await qc.invalidateQueries({ queryKey: ['admin', 'public-holidays'] });
    } catch (err) {
      setError(getUserMessage(err, t));
    } finally {
      setSaving(false);
    }
  };

  const holidays = listQ.data?.holidays ?? [];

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
        <div className="flex-1">
          <h1 className="text-xl font-bold tracking-tight text-green-700">
            {t('publicHolidaysHeading')}
          </h1>
          <p className="text-sm text-neutral-500">{t('publicHolidaysHint')}</p>
        </div>
        <button
          onClick={() => setCreating((s) => !s)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3 py-2 text-sm font-semibold text-white hover:bg-green-800"
          disabled={!country}
        >
          <Plus size={16} /> {t('publicHolidaysAdd')}
        </button>
      </div>

      <section className="grid gap-3 rounded-xl border border-neutral-200 bg-white p-4 md:grid-cols-2">
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            {t('publicHolidaysCountry')}
          </label>
          <select
            value={country}
            onChange={(e) => setCountry(e.target.value)}
            className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          >
            <option value="">— {t('pick')} —</option>
            {(countriesQ.data?.countries ?? []).map((c) => (
              <option key={c.code} value={c.code}>
                {c.name} ({c.code})
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            {t('publicHolidaysYearFilter')}
          </label>
          <select
            value={year}
            onChange={(e) => setYear(e.target.value)}
            className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          >
            {yearOptions.map((y) => (
              <option key={y} value={String(y)}>
                {y}
              </option>
            ))}
          </select>
        </div>
      </section>

      {creating && country && (
        <form
          onSubmit={handleCreate}
          className="grid gap-3 rounded-xl border border-neutral-200 bg-white p-4 md:grid-cols-[1fr_1fr_2fr_auto]"
        >
          <div>
            <label
              htmlFor="holiday-start-date"
              className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600"
            >
              {t('publicHolidaysStartDate')}
            </label>
            <input
              id="holiday-start-date"
              required
              type="date"
              value={createStartDate}
              onChange={(e) => setCreateStartDate(e.target.value)}
              className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
            />
          </div>
          <div>
            <label
              htmlFor="holiday-end-date"
              className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600"
            >
              {t('publicHolidaysEndDate')}
            </label>
            <input
              id="holiday-end-date"
              type="date"
              value={createEndDate}
              onChange={(e) => setCreateEndDate(e.target.value)}
              className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
              {t('publicHolidaysName')}
            </label>
            <input
              required
              value={createName}
              onChange={(e) => setCreateName(e.target.value)}
              placeholder="e.g. Independence Day"
              className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
            />
          </div>
          <div className="flex items-end gap-2">
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 text-sm font-semibold hover:bg-neutral-50"
            >
              <X size={14} />
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-green-700 px-3 text-sm font-semibold text-white disabled:opacity-40 enabled:hover:bg-green-800"
            >
              <Check size={14} /> {saving ? '…' : t('publicHolidaysAdd')}
            </button>
          </div>
        </form>
      )}

      {error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {error}
        </p>
      )}

      {listQ.isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}

      {!listQ.isLoading && (
        <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
          {holidays.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-neutral-500">
              {t('publicHolidaysNoneYet')}
            </p>
          ) : (
            <ul className="divide-y divide-neutral-100">
              {holidays.map((h) => (
                <li
                  key={h.id}
                  className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
                >
                  <div className="flex-1">
                    <p className="font-semibold text-neutral-700">{h.name}</p>
                    <p className="text-xs text-neutral-500">
                      {h.countryCode} · {h.date}
                    </p>
                  </div>
                  <button
                    onClick={() => handleDelete(h.id)}
                    disabled={saving}
                    className="rounded-md border border-neutral-200 p-2 text-danger hover:bg-danger-bg disabled:opacity-40"
                    aria-label="delete"
                  >
                    <Trash2 size={14} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
