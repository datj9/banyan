import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import {
  UserPlus,
  KeyRound,
  Layers,
  GitBranch,
  Building2,
  Tag,
  Plane,
  Globe,
  Coins,
  Landmark,
  Calculator,
  BookOpen,
  CalendarClock,
  CalendarDays,
  MessageSquare,
  Sparkles,
  ChevronDown,
  Calendar,
} from 'lucide-react';
import type { Lang } from '@/lib/i18n';
import { useAuth } from '@/providers/auth';
import { apiFetch } from '@/lib/api';
import { useT, useLang, useViewMode, useSetLang, useSetViewMode } from '@/providers/ui-prefs';
import { mapBackendRole, isOrgConfigRole, type Role } from '@/components/app-shell';
import { getUserMessage } from '@/lib/errors';
import { DATE_FORMATS, formatDate, type DateFormat } from '@/lib/date-format';

interface ApiEmployee {
  id: string;
  employeeCode: string;
  fullName: string;
  email: string;
  jobGrade: string;
  employmentStatus: string;
  salaryCurrency: string;
  countryCode: string | null;
  defaultPayoutCurrency: string | null;
  dateFormat: DateFormat | null;
}

function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() ?? '')
      .join('') || '?'
  );
}

export function Profile() {
  const t = useT();
  const lang = useLang();
  const viewMode = useViewMode();
  const setLang = useSetLang();
  const setViewMode = useSetViewMode();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const role = mapBackendRole(user!.role);
  const [dateFormatError, setDateFormatError] = useState<string | null>(null);
  const { data } = useQuery({
    queryKey: ['employees', 'me'],
    queryFn: () => apiFetch<{ employee: ApiEmployee; role: string }>('/employees/me'),
  });
  const emp = data?.employee;
  const selectedDateFormat = emp?.dateFormat ?? 'DD/MM/YYYY';
  const dateFormatMutation = useMutation({
    mutationFn: (nextDateFormat: DateFormat) =>
      apiFetch<{ employee: ApiEmployee; role: string }>('/employees/me', {
        method: 'PATCH',
        body: JSON.stringify({ dateFormat: nextDateFormat }),
      }),
    onSuccess: () => {
      setDateFormatError(null);
      void queryClient.invalidateQueries({ queryKey: ['employees', 'me'] });
    },
    onError: (error) => setDateFormatError(getUserMessage(error, t, t('errorSubmitFailed'))),
  });

  const name = emp?.fullName ?? user?.email ?? '—';
  const subtitle = emp ? `${emp.jobGrade} · ${emp.employmentStatus}` : (user?.role ?? '');
  const ini = initials(emp?.fullName ?? user?.email ?? '');

  const canInvite = isOrgConfigRole(role, user?.extraRoles?.map(mapBackendRole));

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="flex items-center gap-4 rounded-xl border border-neutral-200 bg-white p-5">
        <div className="flex h-16 w-16 items-center justify-center rounded-full bg-info-bg text-xl font-semibold text-info">
          {ini}
        </div>
        <div className="min-w-0">
          <p className="truncate text-lg font-bold text-green-700">{name}</p>
          <p className="truncate text-sm text-neutral-500">{subtitle}</p>
          {emp?.employeeCode && (
            <p className="mt-0.5 font-mono text-xs text-neutral-400">{emp.employeeCode}</p>
          )}
        </div>
      </div>

      <div>
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-neutral-500">
          {t('helpAndSecurity')}
        </h2>
        <div className="space-y-2">
          <AdminRow
            icon={<BookOpen size={18} />}
            onClick={() => navigate({ to: helpRouteFor(role) })}
            title={t('helpHowToUseHRPortal')}
            sub={t(helpSubKeyFor(role))}
          />
          <AdminRow
            icon={<MessageSquare size={18} />}
            onClick={() => navigate({ to: '/feedback' })}
            title={t('feedbackTitle')}
            sub={t('feedbackProfileSub')}
          />
          <AdminRow
            icon={<Calendar size={18} />}
            onClick={() => navigate({ to: '/calendar-sync' })}
            title="Google Calendar Sync"
            sub={t('calendarSyncProfileSub')}
          />
          <button
            onClick={() => navigate({ to: '/profile/change-password' })}
            className="flex w-full items-center gap-3 rounded-xl border border-neutral-200 bg-white p-4 text-left hover:border-neutral-300"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-neutral-100 text-neutral-700">
              <KeyRound size={18} />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-green-700">{t('changePassword')}</p>
              <p className="text-xs text-neutral-500">{t('changePasswordHint')}</p>
            </div>
          </button>
        </div>
      </div>

      {canInvite && (
        <div>
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-neutral-500">
            {t('adminHeading')}
          </h2>

          <p className="mb-2 mt-3 text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
            {t('groupGeneral')}
          </p>
          <div className="space-y-2">
            <AdminRow
              icon={<UserPlus size={18} />}
              onClick={() => navigate({ to: '/admin/invite' })}
              title={t('inviteUser')}
              sub={t('inviteUserSub')}
            />
            <AdminRow
              icon={<Layers size={18} />}
              onClick={() => navigate({ to: '/admin/job-grades' })}
              title={t('jobGrades')}
              sub={t('jobGradesSub')}
            />
            <AdminRow
              icon={<Building2 size={18} />}
              onClick={() => navigate({ to: '/admin/cost-centers' })}
              title={t('costCenters')}
              sub={t('costCentersDesc')}
            />
            <AdminRow
              icon={<Tag size={18} />}
              onClick={() => navigate({ to: '/admin/claim-categories' })}
              title={t('claimCategories')}
              sub={t('claimCategoriesDesc')}
            />
            <AdminRow
              icon={<Plane size={18} />}
              onClick={() => navigate({ to: '/admin/per-diem-rates' })}
              title={t('perDiemRates')}
              sub={t('perDiemRatesSub')}
            />
            <AdminRow
              icon={<Coins size={18} />}
              onClick={() => navigate({ to: '/admin/exchange-rates' })}
              title="Exchange rates"
              sub="Manage manual FX rates per currency pair and effective date"
            />
            <AdminRow
              icon={<CalendarClock size={18} />}
              onClick={() => navigate({ to: '/admin/leave-policy' })}
              title="Leave policy"
              sub="Annual accrual, tenure milestones, carry-forward"
            />
            <AdminRow
              icon={<CalendarDays size={18} />}
              onClick={() => navigate({ to: '/admin/holidays' })}
              title={t('publicHolidaysTitle')}
              sub={t('publicHolidaysSub')}
            />
            <AdminRow
              icon={<MessageSquare size={18} />}
              onClick={() => navigate({ to: '/admin/feedback' })}
              title={t('adminFeedbackTitle')}
              sub={t('adminFeedbackSubtitle')}
            />
            <AdminRow
              icon={<Sparkles size={18} />}
              onClick={() => navigate({ to: '/admin/upgrade-plans' })}
              title={t('upgradePlansTitle')}
              sub={t('upgradePlansSubtitle')}
            />
          </div>

          <p className="mb-2 mt-4 text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
            {t('groupWorkflows')}
          </p>
          <div className="space-y-2">
            <AdminRow
              icon={<GitBranch size={18} />}
              onClick={() => navigate({ to: '/admin/workflows' })}
              title={t('approvalWorkflows')}
              sub={t('approvalWorkflowsSub')}
            />
          </div>

          <p className="mb-2 mt-4 text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
            {t('groupPayrollConfig')}
          </p>
          <p className="mb-2 text-[11px] text-neutral-400">{t('payrollConfigHint')}</p>
          <div className="space-y-2">
            <AdminRow
              icon={<Globe size={18} />}
              onClick={() => navigate({ to: '/admin/payroll/countries' })}
              title={t('payrollCountries')}
              sub={t('payrollCountriesSub')}
            />
            <AdminRow
              icon={<Coins size={18} />}
              onClick={() => navigate({ to: '/admin/payroll/constants' })}
              title={t('payrollConstants')}
              sub={t('payrollConstantsSub')}
            />
            <AdminRow
              icon={<Landmark size={18} />}
              onClick={() => navigate({ to: '/admin/payroll/brackets' })}
              title={t('taxBrackets')}
              sub={t('taxBracketsSub')}
            />
            <AdminRow
              icon={<Calculator size={18} />}
              onClick={() => navigate({ to: '/admin/payroll/components' })}
              title={t('payrollComponents')}
              sub={t('payrollComponentsSub')}
            />
          </div>
        </div>
      )}

      <div>
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-neutral-500">
          {t('settings')}
        </h2>
        <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
          <Setting label={t('language')}>
            <select
              value={lang}
              onChange={(e) => setLang(e.target.value as Lang)}
              className="bg-transparent text-sm font-medium text-neutral-600 outline-none"
            >
              <option value="en">English</option>
              <option value="id">Bahasa Indonesia</option>
              <option value="vi">Tiếng Việt</option>
            </select>
          </Setting>
          <Setting label={t('viewAs')} last>
            <select
              value={viewMode}
              onChange={(e) => setViewMode(e.target.value as 'card' | 'table')}
              className="bg-transparent text-sm font-medium text-neutral-600 outline-none"
            >
              <option value="card">{t('cardView')}</option>
              <option value="table">{t('tableView')}</option>
            </select>
          </Setting>
        </div>
      </div>

      <div>
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-neutral-500">
          {t('dateFormat')}
        </h2>
        <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
          <div className="flex items-center justify-between px-4 py-3">
            <span className="text-xs text-neutral-500">{t('dateFormat')}</span>
            <div className="relative">
              <select
                value={selectedDateFormat}
                onChange={(event) => dateFormatMutation.mutate(event.target.value as DateFormat)}
                disabled={dateFormatMutation.isPending}
                className="appearance-none rounded-md border border-neutral-200 bg-white py-1.5 pe-7 ps-3 text-sm font-medium text-neutral-700 outline-none hover:border-neutral-300 disabled:opacity-50"
              >
                {DATE_FORMATS.map((fmt) => (
                  <option key={fmt} value={fmt}>
                    {fmt}
                  </option>
                ))}
              </select>
              <ChevronDown
                size={12}
                className="pointer-events-none absolute end-2 top-1/2 -translate-y-1/2 text-neutral-400"
              />
            </div>
          </div>
          <div className="px-4 pb-3 text-xs text-neutral-400">
            {t('dateFormatPreview')}: {formatDate(new Date(2026, 4, 18), selectedDateFormat)}
          </div>
          {dateFormatError && <p className="px-4 pb-2 text-xs text-danger">{dateFormatError}</p>}
        </div>
      </div>
    </div>
  );
}

function AdminRow({
  icon,
  title,
  sub,
  onClick,
}: {
  icon: React.ReactNode;
  title: string;
  sub: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="flex w-full items-center gap-3 rounded-xl border border-neutral-200 bg-white p-4 text-left hover:border-neutral-300"
    >
      <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-green-700 text-white">
        {icon}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-green-700">{title}</p>
        <p className="text-xs text-neutral-500">{sub}</p>
      </div>
    </button>
  );
}

function Setting({
  label,
  children,
  last,
}: {
  label: string;
  children: React.ReactNode;
  last?: boolean;
}) {
  return (
    <div
      className={[
        'flex items-center justify-between px-4 py-3',
        last ? '' : 'border-b border-neutral-100',
      ].join(' ')}
    >
      <span className="text-sm text-green-700">{label}</span>
      {children}
    </div>
  );
}

function helpRouteFor(role: Role): '/help/employee' | '/help/manager' | '/help/admin' {
  if (role === 'hr' || role === 'system_admin') return '/help/admin';
  if (role === 'manager' || role === 'director') return '/help/manager';
  return '/help/employee';
}

function helpSubKeyFor(role: Role): 'helpAdminSub' | 'helpManagerSub' | 'helpEmployeeSub' {
  if (role === 'hr' || role === 'system_admin') return 'helpAdminSub';
  if (role === 'manager' || role === 'director') return 'helpManagerSub';
  return 'helpEmployeeSub';
}
