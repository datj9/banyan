/**
 * Admin Leave Calendar — standalone page extracted from the admin dashboard.
 * Shows approved leave by day in a monthly grid, with country/cost-center filters.
 */
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { DashboardCard } from '@/screens/shared/dashboard-card';

// ─── Types ────────────────────────────────────────────────────────────────────

interface AdminLeaveCalendarEntry {
  employeeName: string;
  employeeCode: string;
  costCenterName: string | null;
  countryCode: string;
  leaveType: string;
  startDate: string;
  endDate: string;
}

interface AdminBirthdayEntry {
  employeeName: string;
  employeeCode: string;
  costCenterName: string | null;
  countryCode: string;
}

interface AdminLeaveCalendarResponse {
  byDate: Record<string, AdminLeaveCalendarEntry[]>;
  birthdays: Record<string, AdminBirthdayEntry[]>;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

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

// ─── Main component ───────────────────────────────────────────────────────────

export function AdminLeaveCalendar() {
  const t = useT();

  const [country, setCountry] = useState('');
  const [costCenter, setCostCenter] = useState('');
  const now = new Date();
  const [calendarMonth, setCalendarMonth] = useState({
    year: now.getUTCFullYear(),
    month: now.getUTCMonth() + 1,
  });

  const calendarQs = (() => {
    const params = new URLSearchParams();
    params.set('year', String(calendarMonth.year));
    params.set('month', String(calendarMonth.month));
    if (country) params.set('country', country);
    if (costCenter) params.set('costCenter', costCenter);
    return `?${params.toString()}`;
  })();

  const calendarQ = useQuery({
    queryKey: ['admin', 'leave-calendar', calendarMonth, country, costCenter],
    queryFn: () => apiFetch<AdminLeaveCalendarResponse>(`/admin/leave/calendar${calendarQs}`),
  });

  const costCenterNamesQ = useQuery({
    queryKey: ['admin', 'cost-center-names'],
    queryFn: () => apiFetch<{ costCenterNames: string[] }>('/admin/employees/cost-center-names'),
  });

  const countries = calendarQ.data
    ? [
        ...new Set(
          Object.values(calendarQ.data.byDate)
            .flat()
            .map((e) => e.countryCode),
        ),
      ]
    : [];
  const costCenters: string[] = costCenterNamesQ.data?.costCenterNames ?? [];

  const calendarCells = useMemo(
    () => buildCalendarCells(calendarMonth.year, calendarMonth.month),
    [calendarMonth.year, calendarMonth.month],
  );

  const shiftMonth = (delta: number) => {
    const next = new Date(Date.UTC(calendarMonth.year, calendarMonth.month - 1 + delta, 1));
    setCalendarMonth({ year: next.getUTCFullYear(), month: next.getUTCMonth() + 1 });
  };

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-xl font-bold text-neutral-800">{t('leaveCalendar')}</h1>
        <p className="mt-0.5 text-sm text-neutral-500">{t('leaveCalendarSub')}</p>
      </div>

      {/* Filters */}
      <div className="mb-6 flex flex-wrap items-center gap-3 rounded-xl border border-neutral-200 bg-white p-4">
        <div className="flex items-center gap-1.5">
          <label className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
            {t('dashFilterCountry')}
          </label>
          <select
            value={country}
            onChange={(e) => setCountry(e.target.value)}
            className="rounded-lg border border-neutral-200 px-2 py-1 text-sm text-neutral-700 focus:outline-none focus:ring-2 focus:ring-green-500"
          >
            <option value="">{t('dashFilterAll')}</option>
            {countries.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-1.5">
          <label className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
            {t('dashFilterCostCenter')}
          </label>
          <select
            value={costCenter}
            onChange={(e) => setCostCenter(e.target.value)}
            className="rounded-lg border border-neutral-200 px-2 py-1 text-sm text-neutral-700 focus:outline-none focus:ring-2 focus:ring-green-500"
          >
            <option value="">{t('dashFilterAll')}</option>
            {costCenters.map((cc) => (
              <option key={cc} value={cc}>
                {cc}
              </option>
            ))}
          </select>
        </div>
      </div>

      <DashboardCard
        title={t('leaveCalendar')}
        subtitle={t('leaveCalendarSub')}
        isLoading={calendarQ.isLoading}
        error={calendarQ.error}
        t={t}
      >
        <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="text-sm font-semibold text-neutral-700">
            {monthLabel(calendarMonth.year, calendarMonth.month)}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              className="rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 hover:border-neutral-300"
            >
              Prev
            </button>
            <button
              type="button"
              onClick={() => shiftMonth(1)}
              className="rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 hover:border-neutral-300"
            >
              Next
            </button>
          </div>
        </div>
        <div className="grid grid-cols-7 overflow-hidden rounded-xl border border-neutral-200 bg-white text-xs">
          {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
            <div
              key={d}
              className="border-b border-neutral-100 bg-neutral-50 px-2 py-2 text-center font-semibold text-neutral-500"
            >
              {d}
            </div>
          ))}
          {calendarCells.map((cell, idx) => {
            const leaves = cell.date ? (calendarQ.data?.byDate?.[cell.date] ?? []) : [];
            const bdays = cell.date ? (calendarQ.data?.birthdays?.[cell.date] ?? []) : [];
            const totalItems = leaves.length + bdays.length;
            return (
              <div
                key={`${cell.date}-${idx}`}
                className="min-h-28 border-b border-r border-neutral-100 p-2 last:border-r-0"
              >
                {cell.day && <div className="mb-1 font-semibold text-neutral-600">{cell.day}</div>}
                <div className="space-y-1">
                  {bdays.slice(0, 4).map((bd) => (
                    <div
                      key={`${cell.date}-bday-${bd.employeeCode}`}
                      className="truncate rounded bg-danger-bg px-1.5 py-0.5 text-[10px] font-medium text-danger-strong"
                      title={`🎂 ${bd.employeeName} — ${t('dashBirthdays')} — ${bd.costCenterName ?? ''}`}
                    >
                      🎂 {bd.employeeName}
                    </div>
                  ))}
                  {leaves.slice(0, Math.max(1, 4 - bdays.length)).map((leave) => (
                    <div
                      key={`${cell.date}-${leave.employeeCode}-${leave.leaveType}`}
                      className="truncate rounded bg-green-100 px-1.5 py-0.5 text-[10px] font-medium text-green-800"
                      title={`${leave.employeeName} — ${labelForLeaveType(leave.leaveType)} — ${leave.costCenterName ?? ''}`}
                    >
                      {leave.employeeName}
                    </div>
                  ))}
                  {totalItems > 4 && (
                    <div className="text-[10px] text-neutral-400">+{totalItems - 4} more</div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </DashboardCard>
    </div>
  );
}
