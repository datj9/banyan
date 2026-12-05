import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, Plus, X, PlayCircle } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { PayrollSubNav } from '@/components/payroll-subnav';
import { getUserMessage } from '@/lib/errors';
import { formatDate, useDateFormat } from '@/lib/date-format';

interface Country {
  code: string;
  name: string;
  currency: string;
  active: boolean;
}

type RunStatus = 'draft' | 'calculated' | 'released' | 'posted';

interface PayRun {
  id: string;
  countryCode: string;
  period: string;
  startDate: string | null;
  endDate: string | null;
  status: RunStatus;
  createdBy: string;
  calculatedAt: string | null;
  releasedAt: string | null;
  postedAt: string | null;
  totals: { payslips: number; totalGross: number; totalNet: number } | null;
  createdAt: string;
}

interface ListResponse {
  runs: PayRun[];
}
interface CountriesResponse {
  countries: Country[];
}

const STATUS_LABELS: Record<RunStatus, string> = {
  draft: 'Draft',
  calculated: 'Calculated',
  released: 'Released',
  posted: 'Posted',
};

const STATUS_COLORS: Record<RunStatus, string> = {
  draft: 'bg-neutral-100 text-neutral-600',
  calculated: 'bg-info-bg text-info',
  released: 'bg-amber-bg text-amber',
  posted: 'bg-success-bg text-success',
};

function fmtNum(n: number): string {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(n);
}

export function AdminPayrollRuns() {
  const t = useT();
  const dateFormat = useDateFormat();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [creating, setCreating] = useState(false);
  const [countryCode, setCountryCode] = useState('');
  const [period, setPeriod] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [saving, setSaving] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const listQ = useQuery({
    queryKey: ['admin', 'payroll', 'runs'],
    queryFn: () => apiFetch<ListResponse>('/payroll/admin/runs'),
  });

  const countriesQ = useQuery({
    queryKey: ['admin', 'payroll', 'countries'],
    queryFn: () => apiFetch<CountriesResponse>('/admin/payroll/countries'),
    enabled: creating,
  });

  const runs = listQ.data?.runs ?? [];

  // Group runs by year, newest year first
  const grouped: Record<string, PayRun[]> = {};
  for (const run of runs) {
    const year = run.period.slice(0, 4);
    if (!grouped[year]) grouped[year] = [];
    grouped[year].push(run);
  }
  const years = Object.keys(grouped).sort((a, b) => Number(b) - Number(a));

  const openCreate = () => {
    setCountryCode('');
    setPeriod('');
    setStartDate('');
    setEndDate('');
    setCreateError(null);
    setCreating(true);
  };

  // Auto-fill start/end when period changes (1st and last day of that month).
  // User can override before submitting.
  const onPeriodChange = (value: string) => {
    setPeriod(value);
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) {
      const [y, m] = value.split('-').map(Number) as [number, number];
      const last = new Date(y, m, 0).getDate();
      setStartDate(`${value}-01`);
      setEndDate(`${value}-${String(last).padStart(2, '0')}`);
    }
  };

  const closeCreate = () => {
    setCreating(false);
    setCreateError(null);
  };

  const create = async (e: FormEvent) => {
    e.preventDefault();
    if (!countryCode || !period || !startDate || !endDate) return;
    if (endDate < startDate) {
      setCreateError('End date must be on or after start date');
      return;
    }
    setCreateError(null);
    setSaving(true);
    try {
      const res = await apiFetch<{ payRunId: string }>('/payroll/admin/runs', {
        method: 'POST',
        body: JSON.stringify({ countryCode, period, startDate, endDate }),
      });
      await qc.invalidateQueries({ queryKey: ['admin', 'payroll', 'runs'] });
      setCreating(false);
      void navigate({ to: '/admin/payroll/runs/$id', params: { id: res.payRunId } });
    } catch (err) {
      setCreateError(getUserMessage(err, t, t('errorCreateFailed')));
    } finally {
      setSaving(false);
    }
  };

  const activeCountries = (countriesQ.data?.countries ?? []).filter((c) => c.active);

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <PayrollSubNav />
      {/* Header */}
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate({ to: '/profile' })}
          className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-neutral-100"
          aria-label={t('back')}
        >
          <ChevronLeft size={20} />
        </button>
        <div className="flex-1">
          <h1 className="text-xl font-bold tracking-tight text-green-700">{t('payrollRuns')}</h1>
          <p className="text-sm text-neutral-500">One regular run per country per period.</p>
        </div>
        <button
          onClick={openCreate}
          className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3 py-2 text-sm font-semibold text-white hover:bg-green-800"
        >
          <Plus size={16} /> {t('newPayrollRun')}
        </button>
      </div>

      {listQ.isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}
      {listQ.error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {getUserMessage(listQ.error, t)}
        </p>
      )}

      {runs.length === 0 && !listQ.isLoading && (
        <div className="rounded-xl border border-dashed border-neutral-300 bg-white p-10 text-center">
          <PlayCircle size={36} className="mx-auto mb-3 text-neutral-300" />
          <p className="text-sm font-medium text-neutral-500">{t('noPayRunsYet')}</p>
        </div>
      )}

      {years.map((year) => (
        <section key={year}>
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-neutral-500">
            {year}
          </h2>
          <div className="divide-y divide-neutral-100 rounded-xl border border-neutral-200 bg-white">
            {(grouped[year] ?? []).map((run) => (
              <button
                key={run.id}
                onClick={() => navigate({ to: '/admin/payroll/runs/$id', params: { id: run.id } })}
                className="flex w-full items-center gap-4 px-4 py-3 text-left hover:bg-neutral-50"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-green-700">{run.countryCode}</span>
                    <span className="text-sm text-neutral-700">{run.period}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${STATUS_COLORS[run.status]}`}
                    >
                      {STATUS_LABELS[run.status]}
                    </span>
                  </div>
                  {run.startDate && run.endDate && (
                    <p className="mt-0.5 text-[11px] text-neutral-400">
                      {run.startDate} → {run.endDate}
                    </p>
                  )}
                  {run.totals && (
                    <p className="mt-0.5 text-xs text-neutral-500">
                      {run.totals.payslips} payslips · gross {fmtNum(run.totals.totalGross)} · net{' '}
                      {fmtNum(run.totals.totalNet)}
                    </p>
                  )}
                </div>
                <div className="shrink-0 text-right text-[11px] text-neutral-400">
                  {run.calculatedAt && <p>Calc {formatDate(run.calculatedAt, dateFormat)}</p>}
                  {run.releasedAt && <p>Released {formatDate(run.releasedAt, dateFormat)}</p>}
                  {run.postedAt && <p>Posted {formatDate(run.postedAt, dateFormat)}</p>}
                </div>
              </button>
            ))}
          </div>
        </section>
      ))}

      {/* Create dialog */}
      {creating && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-neutral-200 bg-white p-6 shadow-xl">
            <div className="mb-5 flex items-center justify-between">
              <h2 className="text-base font-bold text-green-700">{t('newPayrollRun')}</h2>
              <button onClick={closeCreate} className="rounded-lg p-1 hover:bg-neutral-100">
                <X size={18} />
              </button>
            </div>
            <form onSubmit={create} className="space-y-4">
              <div>
                <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
                  Country
                </label>
                {countriesQ.isLoading ? (
                  <p className="text-xs text-neutral-400">Loading countries…</p>
                ) : (
                  <select
                    required
                    value={countryCode}
                    onChange={(e) => setCountryCode(e.target.value)}
                    className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
                  >
                    <option value="">— Select country —</option>
                    {activeCountries.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.name} ({c.code})
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
                  {t('period')}
                </label>
                <input
                  required
                  type="month"
                  value={period}
                  onChange={(e) => onPeriodChange(e.target.value)}
                  className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
                    {t('startDate')}
                  </label>
                  <input
                    required
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
                    {t('endDate')}
                  </label>
                  <input
                    required
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
                  />
                </div>
              </div>
              <p className="text-[11px] text-neutral-500">{t('runDatesHint')}</p>
              {createError && (
                <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
                  {createError}
                </p>
              )}
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={closeCreate}
                  disabled={saving}
                  className="rounded-lg border border-neutral-200 px-4 py-2 text-sm font-semibold hover:bg-neutral-50 disabled:opacity-40"
                >
                  {t('cancel')}
                </button>
                <button
                  type="submit"
                  disabled={saving || !countryCode || !period || !startDate || !endDate}
                  className="rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40 enabled:hover:bg-green-800"
                >
                  {saving ? 'Creating…' : 'Create'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
