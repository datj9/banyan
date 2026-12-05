/**
 * Admin dashboard — 7-card visualized view (HR-13).
 *
 * Cards 1–4: existing employee dashboard data (headcount, probation, leave YTD, birthdays).
 * Cards 5–7: new chart data (leave requests stacked bar, reimbursement line, travel stacked bar).
 *
 * Global filters (time window, country, cost center) drive cards 5–7 and pass
 * country/cost-center filters to cards 1–4 where applicable.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  LineChart,
  Line,
  ResponsiveContainer,
} from 'recharts';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import {
  DashboardFilters,
  EMPTY_DASH_FILTER,
  type DashboardFilterState,
} from '@/screens/shared/dashboard-filters';
import { DashboardCard } from '@/screens/shared/dashboard-card';
import { formatDate, useDateFormat, type DateFormat } from '@/lib/date-format';

// ─── API response types ───────────────────────────────────────────────────────

interface HeadcountByCountry {
  countryCode: string;
  count: number;
}

interface HeadcountByStatus {
  status: string;
  count: number;
}

interface Headcount {
  total: number;
  byCountry: HeadcountByCountry[];
  byStatus: HeadcountByStatus[];
}

interface ProbationEmployee {
  id: string;
  fullName: string;
  countryCode: string;
  jobGrade: string;
  probationEndDate: string;
}

interface ContractEndingEmployee {
  id: string;
  fullName: string;
  countryCode: string;
  jobGrade: string;
  employmentStatus: string;
  separationDate: string;
}

interface LeaveByCountry {
  countryCode: string;
  avgUsedDays: number;
}

interface LeaveTop5 {
  fullName: string;
  jobGrade: string;
  usedDays: number;
}

interface LeaveUsage {
  year: number;
  byCountry: LeaveByCountry[];
  top5: LeaveTop5[];
}

interface UpcomingBirthday {
  fullName: string;
  jobGrade: string;
  countryCode: string;
  birthDate: string;
}

interface EmployeeDashboard {
  headcount: Headcount;
  probationWatchlist: ProbationEmployee[];
  contractEndingSoon: ContractEndingEmployee[];
  leaveUsage: LeaveUsage;
  upcomingBirthdays: UpcomingBirthday[] | null;
}

interface LeaveBarBucket {
  period: string;
  approved: number;
  pending: number;
  rejected: number;
}

interface LeaveDashboardResponse {
  buckets: LeaveBarBucket[];
  pendingCount: number;
  avgApprovalHours: number | null;
}

interface AdminLeaveCalendarEntry {
  employeeName: string;
  employeeCode: string;
  costCenterName: string | null;
  countryCode: string;
  leaveType: string;
  startDate: string;
  endDate: string;
}

interface AdminLeaveCalendarResponse {
  byDate: Record<string, AdminLeaveCalendarEntry[]>;
}

interface ReimbursementBucket {
  month: string;
  total: number;
  currency: string;
}

interface ReimbursementDashboardResponse {
  buckets: ReimbursementBucket[];
  partialConversion: boolean;
  targetCurrency: string;
}

interface TravelBarBucket {
  period: string;
  approved: number;
  pending: number;
  rejected: number;
}

interface TravelDashboardResponse {
  buckets: TravelBarBucket[];
  upcomingTrips: number;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function fmt(n: number): string {
  return new Intl.NumberFormat().format(n);
}

function monthLabel(year: number, month: number): string {
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleString(undefined, {
    month: 'long',
    year: 'numeric',
  });
}

function buildCalendarCells(
  year: number,
  month: number,
): Array<{ date: string; day: number | null }> {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: Array<{ date: string; day: number | null }> = [];
  for (let i = 0; i < first.getUTCDay(); i++) cells.push({ date: '', day: null });
  for (let day = 1; day <= daysInMonth; day++) {
    const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    cells.push({ date, day });
  }
  while (cells.length % 7 !== 0) cells.push({ date: '', day: null });
  return cells;
}

function labelForLeaveType(id: string): string {
  return id.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function fmtDate(iso: string, dateFormat: DateFormat): string {
  return formatDate(iso, dateFormat);
}

function buildQs(filters: DashboardFilterState): string {
  const params = new URLSearchParams();
  if (filters.window) params.set('window', filters.window);
  if (filters.country) params.set('country', filters.country);
  if (filters.costCenter) params.set('costCenter', filters.costCenter);
  return params.toString() ? `?${params.toString()}` : '';
}

// ─── Card 1: Headcount ────────────────────────────────────────────────────────

function HeadcountSection({ headcount, t }: { headcount: Headcount; t: (k: string) => string }) {
  return (
    <div className="grid grid-cols-2 gap-4">
      <div>
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">
          {t('dashByCountry')}
        </p>
        <ul className="space-y-1.5">
          {headcount.byCountry.map((row) => (
            <li key={row.countryCode} className="flex items-center justify-between text-sm">
              <span className="text-neutral-600">{row.countryCode}</span>
              <span className="font-medium text-neutral-800">{fmt(row.count)}</span>
            </li>
          ))}
        </ul>
      </div>
      <div>
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">
          {t('dashByStatus')}
        </p>
        <ul className="space-y-1.5">
          {headcount.byStatus.map((row) => (
            <li key={row.status} className="flex items-center justify-between text-sm">
              <span className="text-neutral-600">{row.status}</span>
              <span className="font-medium text-neutral-800">{fmt(row.count)}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

// ─── Card 2: Probation Watchlist ──────────────────────────────────────────────

function ProbationSection({
  watchlist,
  t,
  dateFormat,
}: {
  watchlist: ProbationEmployee[];
  t: (k: string) => string;
  dateFormat: DateFormat;
}) {
  if (watchlist.length === 0) {
    return <p className="text-sm text-neutral-400">{t('dashProbationEmpty')}</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-neutral-100 text-left text-xs font-semibold uppercase tracking-wide text-neutral-500">
            <th className="pb-2 pe-4">{t('dashColName')}</th>
            <th className="pb-2 pe-4">{t('dashColGrade')}</th>
            <th className="pb-2 pe-4">{t('dashColCountry')}</th>
            <th className="pb-2">{t('dashColEndDate')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-100">
          {watchlist.map((emp) => (
            <tr key={emp.id} className="text-neutral-700">
              <td className="py-2 pe-4 font-medium">{emp.fullName}</td>
              <td className="py-2 pe-4 text-neutral-500">{emp.jobGrade}</td>
              <td className="py-2 pe-4 text-neutral-500">{emp.countryCode}</td>
              <td className="py-2 font-medium text-amber">
                {fmtDate(emp.probationEndDate, dateFormat)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ─── Card 2b: Contract Ending Soon ───────────────────────────────────────────

function ContractEndingSection({
  contractEndingSoon,
  t,
  dateFormat,
}: {
  contractEndingSoon: ContractEndingEmployee[];
  t: (k: string) => string;
  dateFormat: DateFormat;
}) {
  if (contractEndingSoon.length === 0) {
    return <p className="text-sm text-neutral-400">{t('dashContractEndingEmpty')}</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-neutral-100 text-left text-xs font-semibold uppercase tracking-wide text-neutral-500">
            <th className="pb-2 pe-4">{t('dashColName')}</th>
            <th className="pb-2 pe-4">{t('dashColGrade')}</th>
            <th className="pb-2 pe-4">{t('dashColCountry')}</th>
            <th className="pb-2 pe-4">{t('dashColStatus')}</th>
            <th className="pb-2">{t('dashColEndDate')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-100">
          {contractEndingSoon.map((emp) => (
            <tr key={emp.id} className="text-neutral-700">
              <td className="py-2 pe-4 font-medium">{emp.fullName}</td>
              <td className="py-2 pe-4 text-neutral-500">{emp.jobGrade}</td>
              <td className="py-2 pe-4 text-neutral-500">{emp.countryCode}</td>
              <td className="py-2 pe-4 text-neutral-500">{emp.employmentStatus}</td>
              <td className="py-2 font-medium text-amber">
                {fmtDate(emp.separationDate, dateFormat)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ─── Card 3: Leave Usage YTD ──────────────────────────────────────────────────

function LeaveUsageSection({
  leaveUsage,
  t,
}: {
  leaveUsage: LeaveUsage;
  t: (k: string) => string;
}) {
  const hasData = leaveUsage.byCountry.length > 0 || leaveUsage.top5.length > 0;
  if (!hasData) return <p className="text-sm text-neutral-400">{t('dashNoLeaveData')}</p>;
  return (
    <div className="grid grid-cols-2 gap-4">
      <div>
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">
          {t('dashAvgUsed')}
        </p>
        <ul className="space-y-1.5">
          {leaveUsage.byCountry.map((row) => (
            <li key={row.countryCode} className="flex items-center justify-between text-sm">
              <span className="text-neutral-600">{row.countryCode}</span>
              <span className="font-medium text-neutral-800">
                {new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(
                  row.avgUsedDays,
                )}
              </span>
            </li>
          ))}
        </ul>
      </div>
      <div>
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">
          {t('dashTop5Used')}
        </p>
        <ul className="space-y-1.5">
          {leaveUsage.top5.map((emp, rank) => (
            <li key={rank} className="flex items-center justify-between gap-2 text-sm">
              <span className="min-w-0 truncate text-neutral-700">{emp.fullName}</span>
              <span className="shrink-0 font-medium text-neutral-800">{fmt(emp.usedDays)}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

// ─── Card 4: Birthdays ────────────────────────────────────────────────────────

function BirthdaysSection({
  upcomingBirthdays,
  t,
  dateFormat,
}: {
  upcomingBirthdays: UpcomingBirthday[] | null;
  t: (k: string) => string;
  dateFormat: DateFormat;
}) {
  if (!upcomingBirthdays || upcomingBirthdays.length === 0) {
    return <p className="text-sm text-neutral-400">{t('dashBirthdaysUnavailable')}</p>;
  }
  return (
    <ul className="space-y-1.5">
      {upcomingBirthdays.map((emp, rank) => (
        <li key={rank} className="flex items-center justify-between text-sm">
          <span className="text-neutral-700">{emp.fullName}</span>
          <span className="text-neutral-500">{fmtDate(emp.birthDate, dateFormat)}</span>
        </li>
      ))}
    </ul>
  );
}

// ─── Card 5: Leave Requests ───────────────────────────────────────────────────

const LEAVE_COLORS = { approved: '#16a34a', pending: '#d97706', rejected: '#dc2626' };

function LeaveRequestsSection({
  data,
  t,
}: {
  data: LeaveDashboardResponse;
  t: (k: string) => string;
}) {
  if (data.buckets.length === 0) {
    return <p className="text-sm text-neutral-400">{t('dashNoDataWindow')}</p>;
  }
  return (
    <div>
      {/* KPI tiles */}
      <div className="mb-4 flex gap-4">
        <div className="rounded-lg bg-amber-bg px-3 py-2 text-center">
          <p className="text-xs text-amber">{t('dashLeavePendingKpi')}</p>
          <p className="text-xl font-bold text-amber">{fmt(data.pendingCount)}</p>
        </div>
        <div className="rounded-lg bg-neutral-50 px-3 py-2 text-center">
          <p className="text-xs text-neutral-500">{t('dashLeaveAvgApproval')}</p>
          <p className="text-xl font-bold text-neutral-700">
            {data.avgApprovalHours !== null
              ? t('dashLeaveAvgApprovalHours').replace('{hours}', String(data.avgApprovalHours))
              : t('dashLeaveAvgApprovalNa')}
          </p>
        </div>
      </div>

      {/* Stacked bar chart */}
      <ResponsiveContainer width="100%" height={200}>
        <BarChart data={data.buckets} margin={{ top: 0, right: 0, left: -20, bottom: 0 }}>
          <XAxis dataKey="period" tick={{ fontSize: 11 }} />
          <YAxis tick={{ fontSize: 11 }} />
          <Tooltip />
          <Legend iconSize={10} wrapperStyle={{ fontSize: 11 }} />
          <Bar
            dataKey="approved"
            name={t('dashLeaveApproved')}
            stackId="a"
            fill={LEAVE_COLORS.approved}
          />
          <Bar
            dataKey="pending"
            name={t('dashLeavePending')}
            stackId="a"
            fill={LEAVE_COLORS.pending}
          />
          <Bar
            dataKey="rejected"
            name={t('dashLeaveRejected')}
            stackId="a"
            fill={LEAVE_COLORS.rejected}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

// ─── Card 6: Reimbursement ────────────────────────────────────────────────────

const CURRENCY_OPTIONS = ['IDR', 'USD', 'VND', 'all'] as const;
type CurrencyOption = (typeof CURRENCY_OPTIONS)[number];

function ReimbursementSection({
  data,
  currency,
  onCurrencyChange,
  t,
}: {
  data: ReimbursementDashboardResponse;
  currency: CurrencyOption;
  onCurrencyChange: (c: CurrencyOption) => void;
  t: (k: string) => string;
}) {
  // For "all" mode, build one line per currency
  const currencies =
    currency === 'all' ? [...new Set(data.buckets.map((b) => b.currency))] : [currency];

  const chartData =
    currency === 'all'
      ? buildMultiCurrencyData(data.buckets)
      : data.buckets.map((b) => ({ period: b.month, [currency]: b.total }));

  const LINE_COLORS = ['#2563eb', '#16a34a', '#d97706', '#9333ea'];

  if (data.buckets.length === 0) {
    return (
      <div>
        <CurrencyToggle currency={currency} onChange={onCurrencyChange} t={t} />
        <p className="mt-2 text-sm text-neutral-400">{t('dashNoDataWindow')}</p>
      </div>
    );
  }

  return (
    <div>
      <CurrencyToggle currency={currency} onChange={onCurrencyChange} t={t} />
      {data.partialConversion && (
        <p className="mb-2 mt-1 text-xs text-amber">{t('dashReimbPartialNote')}</p>
      )}
      <ResponsiveContainer width="100%" height={200}>
        <LineChart data={chartData} margin={{ top: 4, right: 0, left: -20, bottom: 0 }}>
          <XAxis dataKey="period" tick={{ fontSize: 11 }} />
          <YAxis tick={{ fontSize: 11 }} />
          <Tooltip
            formatter={(value) => (typeof value === 'number' ? fmt(value) : String(value ?? ''))}
          />
          <Legend iconSize={10} wrapperStyle={{ fontSize: 11 }} />
          {currencies.map((ccy, idx) => (
            <Line
              key={ccy}
              type="monotone"
              dataKey={ccy}
              stroke={LINE_COLORS[idx % LINE_COLORS.length]}
              dot={false}
              strokeWidth={2}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function buildMultiCurrencyData(buckets: ReimbursementBucket[]): Record<string, string | number>[] {
  const monthMap = new Map<string, Record<string, number>>();
  for (const b of buckets) {
    if (!monthMap.has(b.month)) monthMap.set(b.month, {});
    const entry = monthMap.get(b.month)!;
    entry[b.currency] = (entry[b.currency] ?? 0) + b.total;
  }
  return Array.from(monthMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([period, values]) => ({ period, ...values }));
}

function CurrencyToggle({
  currency,
  onChange,
  t,
}: {
  currency: CurrencyOption;
  onChange: (c: CurrencyOption) => void;
  t: (k: string) => string;
}) {
  return (
    <div className="mb-2 flex items-center gap-1.5">
      <span className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
        {t('dashReimbCurrencyToggle')}
      </span>
      <div className="flex overflow-hidden rounded-lg border border-neutral-200">
        {CURRENCY_OPTIONS.map((c) => (
          <button
            key={c}
            onClick={() => onChange(c)}
            className={`px-2.5 py-0.5 text-xs font-medium transition-colors ${
              currency === c
                ? 'bg-green-600 text-white'
                : 'bg-white text-neutral-600 hover:bg-neutral-50'
            }`}
          >
            {c === 'all' ? t('dashReimbAllCurrencies') : c}
          </button>
        ))}
      </div>
    </div>
  );
}

// ─── Card 7: Travel ───────────────────────────────────────────────────────────

const TRAVEL_COLORS = { approved: '#16a34a', pending: '#d97706', rejected: '#dc2626' };

function TravelSection({ data, t }: { data: TravelDashboardResponse; t: (k: string) => string }) {
  if (data.buckets.length === 0) {
    return (
      <div>
        <div className="mb-4 rounded-lg bg-neutral-50 px-3 py-2 text-center">
          <p className="text-xs text-neutral-500">{t('dashTravelUpcoming')}</p>
          <p className="text-xl font-bold text-neutral-700">{fmt(data.upcomingTrips)}</p>
        </div>
        <p className="text-sm text-neutral-400">{t('dashNoDataWindow')}</p>
      </div>
    );
  }
  return (
    <div>
      {/* KPI tile */}
      <div className="mb-4 inline-block rounded-lg bg-neutral-50 px-3 py-2 text-center">
        <p className="text-xs text-neutral-500">{t('dashTravelUpcoming')}</p>
        <p className="text-xl font-bold text-neutral-700">{fmt(data.upcomingTrips)}</p>
      </div>

      {/* Stacked bar chart */}
      <ResponsiveContainer width="100%" height={200}>
        <BarChart data={data.buckets} margin={{ top: 0, right: 0, left: -20, bottom: 0 }}>
          <XAxis dataKey="period" tick={{ fontSize: 11 }} />
          <YAxis tick={{ fontSize: 11 }} />
          <Tooltip />
          <Legend iconSize={10} wrapperStyle={{ fontSize: 11 }} />
          <Bar
            dataKey="approved"
            name={t('dashTravelApproved')}
            stackId="a"
            fill={TRAVEL_COLORS.approved}
          />
          <Bar
            dataKey="pending"
            name={t('dashTravelPending')}
            stackId="a"
            fill={TRAVEL_COLORS.pending}
          />
          <Bar
            dataKey="rejected"
            name={t('dashTravelRejected')}
            stackId="a"
            fill={TRAVEL_COLORS.rejected}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────

export function AdminDashboard() {
  const t = useT();
  const dateFormat = useDateFormat();

  const [filters, setFilters] = useState<DashboardFilterState>(EMPTY_DASH_FILTER);
  const [reimbCurrency, setReimbCurrency] = useState<CurrencyOption>('IDR');
  const now = new Date();

  const qs = buildQs(filters);

  // Card 1–4: employee dashboard — respects country/cost-center filters (no time filter)
  const empFilterQs = (() => {
    const params = new URLSearchParams();
    if (filters.country) params.set('country', filters.country);
    if (filters.costCenter) params.set('costCenter', filters.costCenter);
    const str = params.toString();
    return str ? `?${str}` : '';
  })();

  const empQ = useQuery({
    queryKey: ['admin', 'employee-dashboard', filters.country, filters.costCenter],
    queryFn: () =>
      apiFetch<{ dashboard: EmployeeDashboard }>(`/admin/employees/dashboard${empFilterQs}`),
  });

  // Card 5: leave requests
  const leaveQ = useQuery({
    queryKey: ['admin', 'leave-dashboard', qs],
    queryFn: () => apiFetch<LeaveDashboardResponse>(`/admin/leave/dashboard${qs}`),
  });

  // Card 6: reimbursement — build a currency-aware query string for exports
  const reimbExportQs = (() => {
    const params = new URLSearchParams();
    params.set('window', filters.window);
    if (filters.country) params.set('country', filters.country);
    if (filters.costCenter) params.set('costCenter', filters.costCenter);
    params.set('currency', reimbCurrency);
    return `?${params.toString()}`;
  })();
  const reimbQ = useQuery({
    queryKey: ['admin', 'reimbursement-dashboard', qs, reimbCurrency],
    queryFn: () => {
      const params = new URLSearchParams();
      params.set('window', filters.window);
      if (filters.country) params.set('country', filters.country);
      if (filters.costCenter) params.set('costCenter', filters.costCenter);
      params.set('currency', reimbCurrency);
      return apiFetch<ReimbursementDashboardResponse>(
        `/admin/reimbursement/dashboard?${params.toString()}`,
      );
    },
  });

  // Card 7: travel
  const travelQ = useQuery({
    queryKey: ['admin', 'travel-dashboard', qs],
    queryFn: () => apiFetch<TravelDashboardResponse>(`/admin/travel/dashboard${qs}`),
  });

  // Fetch cost center names for the filter dropdown
  const costCenterNamesQ = useQuery({
    queryKey: ['admin', 'cost-center-names'],
    queryFn: () => apiFetch<{ costCenterNames: string[] }>('/admin/employees/cost-center-names'),
  });

  // Collect distinct countries from employee dashboard; cost centers from dedicated endpoint
  const countries = empQ.data
    ? [...new Set(empQ.data.dashboard.headcount.byCountry.map((r) => r.countryCode))]
    : [];
  const costCenters: string[] = costCenterNamesQ.data?.costCenterNames ?? [];

  const isInitialLoading =
    empQ.isLoading && leaveQ.isLoading && reimbQ.isLoading && travelQ.isLoading;

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-xl font-bold text-neutral-800">{t('employeeDashboard')}</h1>
        <p className="mt-0.5 text-sm text-neutral-500">{t('employeeDashboardSub')}</p>
      </div>

      {/* Global filters */}
      <DashboardFilters
        filters={filters}
        onChange={setFilters}
        countries={countries}
        costCenters={costCenters}
        t={t}
      />

      {/* Initial loading skeletons */}
      {isInitialLoading && (
        <div className="space-y-4">
          {[1, 2, 3, 4, 5, 6, 7].map((i) => (
            <div key={i} className="h-48 animate-pulse rounded-xl bg-neutral-100" />
          ))}
        </div>
      )}

      {!isInitialLoading && (
        <div className="space-y-4">
          {/* Card 1: Headcount */}
          <DashboardCard
            title={t('dashHeadcount')}
            isLoading={empQ.isLoading}
            error={empQ.error}
            t={t}
          >
            {empQ.data && (
              <div className="mb-3 flex items-center gap-3">
                <span className="text-3xl font-bold text-green-700">
                  {fmt(empQ.data.dashboard.headcount.total)}
                </span>
                <HeadcountSection headcount={empQ.data.dashboard.headcount} t={t} />
              </div>
            )}
          </DashboardCard>

          {/* Card 2: Probation Watchlist */}
          <DashboardCard
            title={t('dashProbationWatchlist')}
            subtitle={t('dashProbationWatchlistSub')}
            isLoading={empQ.isLoading}
            error={empQ.error}
            t={t}
          >
            {empQ.data && (
              <ProbationSection
                watchlist={empQ.data.dashboard.probationWatchlist}
                t={t}
                dateFormat={dateFormat}
              />
            )}
          </DashboardCard>

          {/* Card 2b: Contract Ending Soon */}
          <DashboardCard
            title={t('dashContractEndingSoon')}
            subtitle={t('dashContractEndingSoonSub')}
            isLoading={empQ.isLoading}
            error={empQ.error}
            t={t}
          >
            {empQ.data && (
              <ContractEndingSection
                contractEndingSoon={empQ.data.dashboard.contractEndingSoon}
                t={t}
                dateFormat={dateFormat}
              />
            )}
          </DashboardCard>

          {/* Card 3: Leave Usage YTD */}
          <DashboardCard
            title={`${t('dashLeaveUsage')} — ${t('dashLeaveYear')} ${empQ.data?.dashboard.leaveUsage.year ?? ''}`}
            isLoading={empQ.isLoading}
            error={empQ.error}
            t={t}
          >
            {empQ.data && <LeaveUsageSection leaveUsage={empQ.data.dashboard.leaveUsage} t={t} />}
          </DashboardCard>

          {/* Card 4: Birthdays */}
          <DashboardCard
            title={t('dashBirthdays')}
            isLoading={empQ.isLoading}
            error={empQ.error}
            t={t}
          >
            {empQ.data && (
              <BirthdaysSection
                upcomingBirthdays={empQ.data.dashboard.upcomingBirthdays}
                t={t}
                dateFormat={dateFormat}
              />
            )}
          </DashboardCard>

          {/* Card 5: Leave Requests */}
          <DashboardCard
            title={t('dashLeaveRequests')}
            subtitle={t('dashLeaveRequestsSub')}
            isLoading={leaveQ.isLoading}
            error={leaveQ.error}
            t={t}
            exportMenu={{
              csvUrl: `/admin/leave/dashboard/export.csv${qs}`,
              xlsxUrl: `/admin/leave/dashboard/export.xlsx${qs}`,
              fullReportPath: '/admin/reports/leave',
              t,
            }}
          >
            {leaveQ.data && <LeaveRequestsSection data={leaveQ.data} t={t} />}
          </DashboardCard>

          {/* Card 6: Reimbursement */}
          <DashboardCard
            title={t('dashReimbursement')}
            subtitle={t('dashReimbursementSub')}
            isLoading={reimbQ.isLoading}
            error={reimbQ.error}
            t={t}
            exportMenu={{
              csvUrl: `/admin/reimbursement/dashboard/export.csv${reimbExportQs}`,
              xlsxUrl: `/admin/reimbursement/dashboard/export.xlsx${reimbExportQs}`,
              fullReportPath: '/admin/reimbursement-report',
              t,
            }}
          >
            {reimbQ.data && (
              <ReimbursementSection
                data={reimbQ.data}
                currency={reimbCurrency}
                onCurrencyChange={setReimbCurrency}
                t={t}
              />
            )}
          </DashboardCard>

          {/* Card 7: Travel */}
          <DashboardCard
            title={t('dashTravel')}
            subtitle={t('dashTravelSub')}
            isLoading={travelQ.isLoading}
            error={travelQ.error}
            t={t}
            exportMenu={{
              csvUrl: `/admin/travel/dashboard/export.csv${qs}`,
              xlsxUrl: `/admin/travel/dashboard/export.xlsx${qs}`,
              fullReportPath: '/admin/travel-report',
              t,
            }}
          >
            {travelQ.data && <TravelSection data={travelQ.data} t={t} />}
          </DashboardCard>
        </div>
      )}
    </div>
  );
}
