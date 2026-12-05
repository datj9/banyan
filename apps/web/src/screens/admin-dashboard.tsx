import { useQuery } from '@tanstack/react-query';
import { useT } from '@/providers/ui-prefs';
import { apiFetch } from '@/lib/api';
import { getUserMessage } from '@/lib/errors';
import { formatDate, useDateFormat, type DateFormat } from '@/lib/date-format';

// ─── Types (mirrors EmployeeDashboardDto from @hr/api) ───────────────────────

interface HeadcountWidget {
  total: number;
  byCountry: Array<{ countryCode: string; count: number }>;
  byStatus: Array<{ status: string; count: number }>;
}

interface ProbationEntry {
  id: string;
  fullName: string;
  countryCode: string;
  jobGrade: string;
  probationEndDate: string;
}

interface LeaveUsageWidget {
  year: number;
  byCountry: Array<{ countryCode: string; avgUsedDays: number }>;
  top5: Array<{ fullName: string; jobGrade: string; usedDays: number }>;
}

interface EmployeeDashboard {
  headcount: HeadcountWidget;
  probationWatchlist: ProbationEntry[];
  leaveUsage: LeaveUsageWidget;
  upcomingBirthdays: Array<{
    fullName: string;
    jobGrade: string;
    countryCode: string;
    birthDate: string;
  }> | null;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function fmtDate(iso: string, dateFormat: DateFormat): string {
  return formatDate(iso, dateFormat);
}

function fmtNumber(n: number): string {
  return new Intl.NumberFormat().format(n);
}

function fmtDecimal(n: number): string {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(n);
}

// ─── Widget components ────────────────────────────────────────────────────────

function StatCard({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
      <p className="text-xs font-semibold uppercase tracking-wide text-neutral-400">{label}</p>
      <p className="mt-1 text-2xl font-bold text-green-700">{value}</p>
    </div>
  );
}

function SectionHeading({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <div>
      <h2 className="text-base font-semibold text-neutral-800">{title}</h2>
      {subtitle && <p className="text-xs text-neutral-500">{subtitle}</p>}
    </div>
  );
}

function HeadcountSection({ widget, t }: { widget: HeadcountWidget; t: (k: string) => string }) {
  return (
    <section className="space-y-3">
      <SectionHeading title={t('dashHeadcount')} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatCard label={t('headcount')} value={fmtNumber(widget.total)} />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-400">
            {t('dashByCountry')}
          </p>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-neutral-500">
                <th className="pb-1 font-medium">Country</th>
                <th className="pb-1 text-right font-medium">Count</th>
              </tr>
            </thead>
            <tbody>
              {widget.byCountry.map((row) => (
                <tr key={row.countryCode} className="border-t border-neutral-100">
                  <td className="py-1 font-medium text-neutral-700">{row.countryCode}</td>
                  <td className="py-1 text-right text-neutral-600">{fmtNumber(row.count)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-400">
            {t('dashByStatus')}
          </p>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-neutral-500">
                <th className="pb-1 font-medium">Status</th>
                <th className="pb-1 text-right font-medium">Count</th>
              </tr>
            </thead>
            <tbody>
              {widget.byStatus.map((row) => (
                <tr key={row.status} className="border-t border-neutral-100">
                  <td className="py-1 font-medium text-neutral-700">{row.status}</td>
                  <td className="py-1 text-right text-neutral-600">{fmtNumber(row.count)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

function ProbationSection({
  watchlist,
  t,
  dateFormat,
}: {
  watchlist: ProbationEntry[];
  t: (k: string) => string;
  dateFormat: DateFormat;
}) {
  return (
    <section className="space-y-3">
      <SectionHeading
        title={t('dashProbationWatchlist')}
        subtitle={t('dashProbationWatchlistSub')}
      />
      {watchlist.length === 0 ? (
        <p className="text-sm text-neutral-500">{t('dashProbationEmpty')}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white shadow-sm">
          <table className="w-full text-sm">
            <thead className="bg-neutral-50">
              <tr className="text-left text-xs text-neutral-500">
                <th className="px-4 py-2 font-semibold">Name</th>
                <th className="px-4 py-2 font-semibold">Country</th>
                <th className="px-4 py-2 font-semibold">Role / Grade</th>
                <th className="px-4 py-2 text-right font-semibold">Probation ends</th>
              </tr>
            </thead>
            <tbody>
              {watchlist.map((emp) => (
                <tr key={emp.id} className="border-t border-neutral-100 hover:bg-neutral-50">
                  <td className="px-4 py-2 font-medium text-neutral-700">{emp.fullName}</td>
                  <td className="px-4 py-2 text-neutral-500">{emp.countryCode}</td>
                  <td className="px-4 py-2 text-neutral-500">{emp.jobGrade}</td>
                  <td className="px-4 py-2 text-right text-neutral-700">
                    {fmtDate(emp.probationEndDate, dateFormat)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function LeaveUsageSection({ widget, t }: { widget: LeaveUsageWidget; t: (k: string) => string }) {
  if (widget.byCountry.length === 0 && widget.top5.length === 0) {
    return (
      <section className="space-y-3">
        <SectionHeading title={t('dashLeaveUsage')} />
        <p className="text-sm text-neutral-500">{t('dashNoLeaveData')}</p>
      </section>
    );
  }

  return (
    <section className="space-y-3">
      <SectionHeading title={`${t('dashLeaveUsage')} — ${t('dashLeaveYear')} ${widget.year}`} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-400">
            {t('dashAvgUsed')}
          </p>
          {widget.byCountry.length === 0 ? (
            <p className="text-sm text-neutral-400">{t('dashNoLeaveData')}</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-neutral-500">
                  <th className="pb-1 font-medium">Country</th>
                  <th className="pb-1 text-right font-medium">Avg days</th>
                </tr>
              </thead>
              <tbody>
                {widget.byCountry.map((row) => (
                  <tr key={row.countryCode} className="border-t border-neutral-100">
                    <td className="py-1 font-medium text-neutral-700">{row.countryCode}</td>
                    <td className="py-1 text-right text-neutral-600">
                      {fmtDecimal(row.avgUsedDays)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-400">
            {t('dashTop5Used')}
          </p>
          {widget.top5.length === 0 ? (
            <p className="text-sm text-neutral-400">{t('dashNoLeaveData')}</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-neutral-500">
                  <th className="pb-1 font-medium">Name</th>
                  <th className="pb-1 font-medium">Grade</th>
                  <th className="pb-1 text-right font-medium">Used</th>
                </tr>
              </thead>
              <tbody>
                {widget.top5.map((emp, i) => (
                  <tr key={i} className="border-t border-neutral-100">
                    <td className="py-1 font-medium text-neutral-700">{emp.fullName}</td>
                    <td className="py-1 text-neutral-500">{emp.jobGrade}</td>
                    <td className="py-1 text-right text-neutral-600">{fmtDecimal(emp.usedDays)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </section>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────

export function AdminDashboard() {
  const t = useT();
  const dateFormat = useDateFormat();

  const { data, isLoading, error } = useQuery({
    queryKey: ['admin', 'employees', 'dashboard'],
    queryFn: () => apiFetch<{ dashboard: EmployeeDashboard }>('/admin/employees/dashboard'),
  });

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-green-700">
          {t('employeeDashboard')}
        </h1>
        <p className="text-sm text-neutral-500">{t('employeeDashboardSub')}</p>
      </div>

      {isLoading && (
        <div className="py-12 text-center">
          <p className="text-sm text-neutral-400" data-testid="dashboard-loading">
            {t('loading')}
          </p>
        </div>
      )}

      {error && (
        <div
          className="rounded-lg border border-danger-border bg-danger-bg px-4 py-3 text-sm text-danger"
          data-testid="dashboard-error"
        >
          {getUserMessage(error, t, t('errorLoadFailed'))}
        </div>
      )}

      {data?.dashboard && (
        <div className="space-y-8">
          <HeadcountSection widget={data.dashboard.headcount} t={t} />
          <ProbationSection
            watchlist={data.dashboard.probationWatchlist}
            t={t}
            dateFormat={dateFormat}
          />
          <LeaveUsageSection widget={data.dashboard.leaveUsage} t={t} />

          {/* Upcoming birthdays — birth_date not in schema for v1 */}
          <section className="space-y-2">
            <SectionHeading title={t('dashBirthdays')} />
            <p className="text-sm text-neutral-400" data-testid="birthdays-unavailable">
              {t('dashBirthdaysUnavailable')}
            </p>
          </section>
        </div>
      )}
    </div>
  );
}
