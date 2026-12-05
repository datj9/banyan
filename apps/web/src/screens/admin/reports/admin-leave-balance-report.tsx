/**
 * Admin Leave Balance Snapshot screen (HR-11).
 *
 * Filter panel → results table → CSV export.
 * API: GET /admin/reports/leave-balance?year=&country=&leaveType=&employeeId=
 * CSV: GET /admin/reports/leave-balance/export.csv?<same>
 */
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, FileDown, Loader2 } from 'lucide-react';
import { useNavigate } from '@tanstack/react-router';
import { apiFetch, getAccessToken } from '@/lib/api';
import { getUserMessage } from '@/lib/errors';
import { useT } from '@/providers/ui-prefs';

// ─── Types ────────────────────────────────────────────────────────────────────

interface LeaveBalanceRow {
  employeeCode: string;
  fullName: string;
  country: string;
  costCenter: string | null;
  leaveType: string;
  year: number;
  accrued: number;
  carriedIn: number;
  used: number;
  available: number;
}

interface LeaveBalanceResult {
  rows: LeaveBalanceRow[];
  hasMore: boolean;
}

interface Filters {
  year: string;
  country: string;
  leaveType: string;
  employeeId: string;
}

interface Country {
  code: string;
  name: string;
}

interface CountriesResponse {
  countries: Country[];
}

interface LeavePolicy {
  specialQuotas?: Record<string, number>;
}

interface LeavePolicyResponse {
  global: LeavePolicy | null;
  countries: LeavePolicy[];
}

interface Employee {
  id: string;
  fullName: string;
}

interface EmployeesResponse {
  employees: Employee[];
}

const CURRENT_YEAR = String(new Date().getFullYear());

const EMPTY_FILTERS: Filters = {
  year: CURRENT_YEAR,
  country: '',
  leaveType: '',
  employeeId: '',
};

// ─── Helpers ─────────────────────────────────────────────────────────────────

function buildQuery(filters: Filters): string {
  const params = new URLSearchParams();
  if (filters.year) params.set('year', filters.year);
  if (filters.country) params.set('country', filters.country);
  if (filters.leaveType) params.set('leaveType', filters.leaveType);
  if (filters.employeeId) params.set('employeeId', filters.employeeId);
  return params.toString();
}

// ─── Component ────────────────────────────────────────────────────────────────

export function AdminLeaveBalanceReport() {
  const t = useT();
  const navigate = useNavigate();
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [applied, setApplied] = useState<Filters>(EMPTY_FILTERS);
  const [csvError, setCsvError] = useState<unknown>(null);

  const query = useQuery<LeaveBalanceResult>({
    queryKey: ['admin-leave-balance-report', applied],
    queryFn: () => {
      const qs = buildQuery(applied);
      return apiFetch<LeaveBalanceResult>(`/admin/reports/leave-balance${qs ? `?${qs}` : ''}`);
    },
  });

  const countriesQ = useQuery<CountriesResponse>({
    queryKey: ['admin', 'payroll', 'countries'],
    queryFn: () => apiFetch<CountriesResponse>('/admin/payroll/countries'),
  });

  const leavePolicyQ = useQuery<LeavePolicyResponse>({
    queryKey: ['admin', 'leave-policy', 'list'],
    queryFn: () => apiFetch<LeavePolicyResponse>('/admin/leave-policy'),
  });

  const employeesQ = useQuery<EmployeesResponse>({
    queryKey: ['admin', 'employees'],
    queryFn: () => apiFetch<EmployeesResponse>('/admin/employees'),
  });

  const leaveTypeOptions = useMemo(() => {
    const set = new Set<string>(['annual']);
    const global = leavePolicyQ.data?.global?.specialQuotas ?? {};
    Object.keys(global).forEach((k) => set.add(k));
    (leavePolicyQ.data?.countries ?? []).forEach((p) =>
      Object.keys(p.specialQuotas ?? {}).forEach((k) => set.add(k)),
    );
    const arr = Array.from(set);
    return ['annual', ...arr.filter((k) => k !== 'annual').sort()];
  }, [leavePolicyQ.data]);

  function downloadFile(format: 'csv' | 'xlsx') {
    setCsvError(null);
    const token = getAccessToken();
    const qs = buildQuery(applied);
    const url = `/api/admin/reports/leave-balance/export.${format}${qs ? `?${qs}` : ''}`;
    fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
      .then((r) => {
        if (!r.ok) throw new Error(`Export failed: ${r.status} ${r.statusText}`);
        return r.blob();
      })
      .then((blob) => {
        const anchor = document.createElement('a');
        anchor.href = URL.createObjectURL(blob);
        anchor.download = `leave-balance-report-${applied.year || CURRENT_YEAR}.${format}`;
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
          <h1 className="text-xl font-bold tracking-tight text-green-700">
            {t('leaveBalanceReport')}
          </h1>
          <p className="text-xs text-neutral-500">{t('leaveBalanceReportDesc')}</p>
        </div>
      </div>

      {/* Filter panel */}
      <section
        className="rounded-xl border border-neutral-200 bg-white p-4"
        data-testid="leave-balance-filters"
      >
        <div className="grid gap-3 sm:grid-cols-4">
          <label className="flex flex-col gap-1 text-xs font-medium text-neutral-600">
            {t('filterYear')}
            <input
              type="number"
              value={filters.year}
              onChange={(e) => setFilters((f) => ({ ...f, year: e.target.value }))}
              min={2020}
              max={2100}
              className="h-9 rounded-lg border border-neutral-200 px-3 text-sm outline-none focus:border-green-400"
            />
          </label>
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
            {t('filterEmployee')}
            <select
              value={filters.employeeId}
              onChange={(e) => setFilters((f) => ({ ...f, employeeId: e.target.value }))}
              className="h-9 rounded-lg border border-neutral-200 px-3 text-sm outline-none focus:border-green-400"
              data-testid="filter-employee"
            >
              <option value="">{t('all')}</option>
              {(employeesQ.data?.employees ?? []).map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.fullName}
                </option>
              ))}
            </select>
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
          data-testid="leave-balance-loading"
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
          data-testid="leave-balance-csv-error"
        >
          {getUserMessage(csvError, t)}
        </p>
      )}

      {/* Results */}
      {data && (
        <>
          {/* hasMore banner */}
          {data.hasMore && (
            <p className="rounded-md border border-amber-border bg-amber-bg px-3 py-2 text-xs text-amber">
              {t('hasMoreRows')}
            </p>
          )}

          {/* Actions */}
          <div className="flex gap-2">
            <button
              onClick={downloadCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm font-semibold text-neutral-700 hover:bg-neutral-50"
              data-testid="leave-balance-csv-btn"
            >
              <FileDown size={14} /> {t('exportCsvBtn')}
            </button>
            <button
              onClick={() => downloadFile('xlsx')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm font-semibold text-neutral-700 hover:bg-neutral-50"
              data-testid="leave-balance-xlsx-btn"
            >
              <FileDown size={14} /> {t('exportXlsxBtn')}
            </button>
          </div>

          {/* Table */}
          {data.rows.length === 0 ? (
            <p className="text-sm text-neutral-500" data-testid="leave-balance-empty">
              {t('noLeaveBalances')}
            </p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
              <table className="min-w-full text-sm" data-testid="leave-balance-table">
                <thead>
                  <tr className="border-b border-neutral-100 bg-neutral-50 text-xs font-semibold uppercase tracking-wide text-neutral-500">
                    <th className="px-4 py-3 text-start">{t('colEmployeeCode')}</th>
                    <th className="px-4 py-3 text-start">{t('colFullName')}</th>
                    <th className="px-4 py-3 text-start">{t('colCountry')}</th>
                    <th className="px-4 py-3 text-start">{t('colCostCenter')}</th>
                    <th className="px-4 py-3 text-start">{t('colLeaveType')}</th>
                    <th className="px-4 py-3 text-end">{t('colYear')}</th>
                    <th className="px-4 py-3 text-end">{t('colAccrued')}</th>
                    <th className="px-4 py-3 text-end">{t('colCarriedIn')}</th>
                    <th className="px-4 py-3 text-end">{t('colUsed')}</th>
                    <th className="px-4 py-3 text-end">{t('colAvailable')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {data.rows.map((row, idx) => (
                    <tr
                      key={`${row.employeeCode}-${row.leaveType}-${idx}`}
                      className="hover:bg-neutral-50"
                    >
                      <td className="px-4 py-2 font-mono text-xs text-neutral-600">
                        {row.employeeCode}
                      </td>
                      <td className="px-4 py-2">{row.fullName}</td>
                      <td className="px-4 py-2 text-neutral-500">{row.country}</td>
                      <td className="px-4 py-2 text-neutral-500">{row.costCenter ?? '—'}</td>
                      <td className="px-4 py-2">{row.leaveType}</td>
                      <td className="px-4 py-2 text-end text-neutral-500">{row.year}</td>
                      <td className="px-4 py-2 text-end">{row.accrued}</td>
                      <td className="px-4 py-2 text-end">{row.carriedIn}</td>
                      <td className="px-4 py-2 text-end">{row.used}</td>
                      <td
                        className={[
                          'px-4 py-2 text-end font-semibold',
                          row.available < 0 ? 'text-danger' : 'text-green-700',
                        ].join(' ')}
                      >
                        {row.available}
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
