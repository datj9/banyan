/**
 * Admin Leave Requests Report screen (HR-11).
 *
 * Filter panel → results table → CSV export.
 * API: GET /admin/reports/leave?country=&startDate=&endDate=&leaveType=&status=&employeeId=
 * CSV: GET /admin/reports/leave/export.csv?<same>
 */
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, FileDown, Loader2 } from 'lucide-react';
import { useNavigate } from '@tanstack/react-router';
import { apiFetch, getAccessToken } from '@/lib/api';
import { getUserMessage } from '@/lib/errors';
import { useT } from '@/providers/ui-prefs';
import { formatDate, useDateFormat } from '@/lib/date-format';

// ─── Types ────────────────────────────────────────────────────────────────────

interface LeaveReportRow {
  id: string;
  employeeCode: string;
  fullName: string;
  country: string;
  costCenter: string | null;
  leaveType: string;
  startDate: string;
  endDate: string;
  dayPortionSummary: string;
  days: number;
  status: string;
  submittedAt: string;
}

interface LeaveReportResult {
  rows: LeaveReportRow[];
  hasMore: boolean;
  summary: {
    total: number;
    totalDaysApproved: number;
    byType: Record<string, number>;
  };
}

interface Filters {
  country: string;
  startDate: string;
  endDate: string;
  leaveType: string;
  status: string;
  employeeId: string;
}

const EMPTY_FILTERS: Filters = {
  country: '',
  startDate: '',
  endDate: '',
  leaveType: '',
  status: '',
  employeeId: '',
};

// ─── Helpers ─────────────────────────────────────────────────────────────────

function buildQuery(filters: Filters): string {
  const params = new URLSearchParams();
  if (filters.country) params.set('country', filters.country);
  if (filters.startDate) params.set('startDate', filters.startDate);
  if (filters.endDate) params.set('endDate', filters.endDate);
  if (filters.leaveType) params.set('leaveType', filters.leaveType);
  if (filters.status) params.set('status', filters.status);
  if (filters.employeeId) params.set('employeeId', filters.employeeId);
  return params.toString();
}

// ─── Component ────────────────────────────────────────────────────────────────

export function AdminLeaveReport() {
  const t = useT();
  const dateFormat = useDateFormat();
  const navigate = useNavigate();
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [applied, setApplied] = useState<Filters>(EMPTY_FILTERS);
  const [csvError, setCsvError] = useState<unknown>(null);

  const query = useQuery<LeaveReportResult>({
    queryKey: ['admin-leave-report', applied],
    queryFn: () => {
      const qs = buildQuery(applied);
      return apiFetch<LeaveReportResult>(`/admin/reports/leave${qs ? `?${qs}` : ''}`);
    },
  });

  const countriesQ = useQuery({
    queryKey: ['admin', 'payroll', 'countries'],
    queryFn: () =>
      apiFetch<{ countries: { code: string; name: string }[] }>('/admin/payroll/countries'),
  });

  const leavePolicyQ = useQuery({
    queryKey: ['admin', 'leave-policy', 'list'],
    queryFn: () =>
      apiFetch<{
        global: { specialQuotas?: Record<string, number> } | null;
        countries: { specialQuotas?: Record<string, number> }[];
      }>('/admin/leave-policy'),
  });

  const leaveTypeOptions = useMemo(() => {
    const set = new Set<string>(['annual']);
    const global = leavePolicyQ.data?.global?.specialQuotas ?? {};
    Object.keys(global).forEach((k) => set.add(k));
    (leavePolicyQ.data?.countries ?? []).forEach((p) =>
      Object.keys(p.specialQuotas ?? {}).forEach((k) => set.add(k)),
    );
    const arr = Array.from(set);
    // Keep 'annual' first, then alpha sort
    return ['annual', ...arr.filter((k) => k !== 'annual').sort()];
  }, [leavePolicyQ.data]);

  function downloadFile(format: 'csv' | 'xlsx') {
    setCsvError(null);
    const token = getAccessToken();
    const qs = buildQuery(applied);
    const url = `/api/admin/reports/leave/export.${format}${qs ? `?${qs}` : ''}`;
    fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
      .then((r) => {
        if (!r.ok) throw new Error(`Export failed: ${r.status} ${r.statusText}`);
        return r.blob();
      })
      .then((blob) => {
        const anchor = document.createElement('a');
        anchor.href = URL.createObjectURL(blob);
        anchor.download = `leave-report.${format}`;
        anchor.click();
        URL.revokeObjectURL(anchor.href);
      })
      .catch((err: unknown) => {
        setCsvError(err);
      });
  }

  const downloadCsv = () => downloadFile('csv');

  const handleApply = () => setApplied({ ...filters });
  const handleClear = () => {
    setFilters(EMPTY_FILTERS);
    setApplied(EMPTY_FILTERS);
  };

  const data = query.data;

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      {/* Header */}
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate({ to: '/admin/reports' })}
          className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-neutral-100"
          aria-label={t('back')}
        >
          <ChevronLeft size={20} />
        </button>
        <div className="flex-1">
          <h1 className="text-xl font-bold tracking-tight text-green-700">{t('leaveReport')}</h1>
          <p className="text-xs text-neutral-500">{t('leaveReportDesc')}</p>
        </div>
      </div>

      {/* Filter panel */}
      <section
        className="rounded-xl border border-neutral-200 bg-white p-4"
        data-testid="leave-report-filters"
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-xs font-medium text-neutral-600">
            {t('filterCountry')}
            <select
              value={filters.country}
              onChange={(e) => setFilters((f) => ({ ...f, country: e.target.value }))}
              className="h-9 rounded-lg border border-neutral-200 px-3 text-sm outline-none focus:border-green-400"
              data-testid="filter-country"
            >
              <option value="">{t('all')}</option>
              {(countriesQ.data?.countries ?? []).map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name ? `${c.code} — ${c.name}` : c.code}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-neutral-600">
            {t('filterStartDate')}
            <input
              type="date"
              value={filters.startDate}
              onChange={(e) => setFilters((f) => ({ ...f, startDate: e.target.value }))}
              className="h-9 rounded-lg border border-neutral-200 px-3 text-sm outline-none focus:border-green-400"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-neutral-600">
            {t('filterEndDate')}
            <input
              type="date"
              value={filters.endDate}
              onChange={(e) => setFilters((f) => ({ ...f, endDate: e.target.value }))}
              className="h-9 rounded-lg border border-neutral-200 px-3 text-sm outline-none focus:border-green-400"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-neutral-600">
            {t('filterLeaveType')}
            <select
              value={filters.leaveType}
              onChange={(e) => setFilters((f) => ({ ...f, leaveType: e.target.value }))}
              className="h-9 rounded-lg border border-neutral-200 px-3 text-sm outline-none focus:border-green-400"
              data-testid="filter-leave-type"
            >
              <option value="">{t('all')}</option>
              {leaveTypeOptions.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-neutral-600">
            {t('filterStatus')}
            <select
              value={filters.status}
              onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}
              className="h-9 rounded-lg border border-neutral-200 px-3 text-sm outline-none focus:border-green-400"
            >
              <option value="">{t('all')}</option>
              <option value="pending">{t('pending')}</option>
              <option value="approved">{t('approved')}</option>
              <option value="rejected">{t('rejected')}</option>
              <option value="cancelled">{t('cancelled')}</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-neutral-600">
            {t('filterEmployee')}
            <input
              type="text"
              value={filters.employeeId}
              onChange={(e) => setFilters((f) => ({ ...f, employeeId: e.target.value }))}
              placeholder="UUID"
              className="h-9 rounded-lg border border-neutral-200 px-3 text-sm outline-none focus:border-green-400"
            />
          </label>
        </div>
        <div className="mt-3 flex gap-2">
          <button
            onClick={handleApply}
            className="rounded-lg bg-green-600 px-4 py-2 text-sm font-semibold text-white hover:bg-green-700"
          >
            {t('filter')}
          </button>
          <button
            onClick={handleClear}
            className="rounded-lg border border-neutral-200 bg-white px-4 py-2 text-sm font-semibold text-neutral-600 hover:bg-neutral-50"
          >
            {t('clear')}
          </button>
        </div>
      </section>

      {/* State: loading */}
      {query.isLoading && (
        <div
          className="flex items-center gap-2 text-sm text-neutral-500"
          data-testid="leave-report-loading"
        >
          <Loader2 size={14} className="animate-spin" />
          {t('loading')}
        </div>
      )}

      {/* State: error */}
      {query.error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {getUserMessage(query.error, t)}
        </p>
      )}

      {/* CSV download error */}
      {csvError != null && (
        <p
          className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger"
          data-testid="leave-report-csv-error"
        >
          {getUserMessage(csvError, t)}
        </p>
      )}

      {/* Results */}
      {data && (
        <>
          {/* Summary cards */}
          <div className="grid gap-3 sm:grid-cols-3" data-testid="leave-report-summary">
            <Stat label={t('summaryTotalRequests')} value={String(data.summary.total)} />
            <Stat
              label={t('summaryDaysApproved')}
              value={data.summary.totalDaysApproved.toFixed(1)}
            />
            <div className="rounded-xl border border-neutral-200 bg-white p-3">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                {t('summaryByType')}
              </p>
              <ul className="mt-1 space-y-0.5 text-xs text-neutral-600">
                {Object.entries(data.summary.byType).map(([lt, d]) => (
                  <li key={lt} className="flex justify-between">
                    <span>{lt}</span>
                    <span className="font-semibold">{d.toFixed(1)}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* hasMore banner */}
          {data.hasMore && (
            <p className="rounded-md border border-amber-border bg-amber-bg px-3 py-2 text-xs text-amber">
              {t('hasMoreRows')}
            </p>
          )}

          {/* Day count note */}
          <p className="text-xs text-neutral-400">{t('dayCountNote')}</p>

          {/* Actions */}
          <div className="flex gap-2">
            <button
              onClick={downloadCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm font-semibold text-neutral-700 hover:bg-neutral-50"
              data-testid="leave-report-csv-btn"
            >
              <FileDown size={14} /> {t('exportCsvBtn')}
            </button>
            <button
              onClick={() => downloadFile('xlsx')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm font-semibold text-neutral-700 hover:bg-neutral-50"
              data-testid="leave-report-xlsx-btn"
            >
              <FileDown size={14} /> {t('exportXlsxBtn')}
            </button>
          </div>

          {/* Table */}
          {data.rows.length === 0 ? (
            <p className="text-sm text-neutral-500" data-testid="leave-report-empty">
              {t('noLeaveReports')}
            </p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
              <table className="min-w-full text-sm" data-testid="leave-report-table">
                <thead>
                  <tr className="border-b border-neutral-100 bg-neutral-50 text-xs font-semibold uppercase tracking-wide text-neutral-500">
                    <th className="px-4 py-3 text-start">{t('colEmployeeCode')}</th>
                    <th className="px-4 py-3 text-start">{t('colFullName')}</th>
                    <th className="px-4 py-3 text-start">{t('colCountry')}</th>
                    <th className="px-4 py-3 text-start">{t('colCostCenter')}</th>
                    <th className="px-4 py-3 text-start">{t('colLeaveType')}</th>
                    <th className="px-4 py-3 text-start">{t('colStartDate')}</th>
                    <th className="px-4 py-3 text-start">{t('colEndDate')}</th>
                    <th className="px-4 py-3 text-start">{t('colDayPortion')}</th>
                    <th className="px-4 py-3 text-end">{t('colDays')}</th>
                    <th className="px-4 py-3 text-start">{t('colStatus')}</th>
                    <th className="px-4 py-3 text-start">{t('colSubmittedAt')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {data.rows.map((row) => (
                    <tr key={row.id} className="hover:bg-neutral-50">
                      <td className="px-4 py-2 font-mono text-xs text-neutral-600">
                        {row.employeeCode}
                      </td>
                      <td className="px-4 py-2">{row.fullName}</td>
                      <td className="px-4 py-2 text-neutral-500">{row.country}</td>
                      <td className="px-4 py-2 text-neutral-500">{row.costCenter ?? '—'}</td>
                      <td className="px-4 py-2">{row.leaveType}</td>
                      <td className="px-4 py-2 text-neutral-500">{row.startDate}</td>
                      <td className="px-4 py-2 text-neutral-500">{row.endDate}</td>
                      <td className="px-4 py-2 text-neutral-500 text-xs">
                        {row.dayPortionSummary}
                      </td>
                      <td className="px-4 py-2 text-end font-semibold">{row.days}</td>
                      <td className="px-4 py-2">
                        <StatusBadge status={row.status} t={t} />
                      </td>
                      <td className="px-4 py-2 text-xs text-neutral-400">
                        {formatDate(row.submittedAt, dateFormat)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-3">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500">{label}</p>
      <p className="mt-1 text-lg font-bold text-neutral-700">{value}</p>
    </div>
  );
}

function StatusBadge({ status, t }: { status: string; t: (k: string) => string }) {
  const colors: Record<string, string> = {
    approved: 'bg-green-100 text-green-700',
    pending: 'bg-amber-bg text-amber',
    rejected: 'bg-danger-bg text-danger',
    cancelled: 'bg-neutral-100 text-neutral-500',
  };
  return (
    <span
      className={[
        'inline-block rounded-full px-2 py-0.5 text-xs font-semibold',
        colors[status] ?? 'bg-neutral-100 text-neutral-500',
      ].join(' ')}
    >
      {t(status)}
    </span>
  );
}
