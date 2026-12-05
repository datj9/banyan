import { useQuery } from '@tanstack/react-query';
import type { DayPortion } from '@/lib/leave';
import { useNavigate } from '@tanstack/react-router';
import {
  Receipt,
  Calendar,
  Plane,
  Wallet,
  ChevronRight,
  Users,
  ClipboardList,
  Inbox,
} from 'lucide-react';
import { StatusBadge } from '@/components/status-badge';
import { CategoryChip } from '@/components/category-chip';
import { EmptyState } from '@/components/ui';
import { formatIDR, LEAVE_TYPES, type ClaimStatus } from '@/lib/data';
import type { Lang } from '@/lib/i18n';
import { formatAmount } from '@/lib/currency';
import { useClaimCategories, findByCode, nameFor, type ClaimCategory } from '@/lib/categories';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/providers/auth';
import { useT, useLang } from '@/providers/ui-prefs';
import { mapBackendRole, isAdminRole, isApproverRole } from '@/components/app-shell';
import { formatDate, useDateFormat, type DateFormat } from '@/lib/date-format';

interface ApiEmployeeMe {
  employee: { fullName: string; jobGrade: string; employmentStatus: string };
  role: string;
}
interface ApiAdminStats {
  headcount: number;
  onLeaveToday: number;
  pendingClaims: number;
  pendingLeave: number;
  payrollNext: string;
  payrollStatus: string;
}

// numeric(14,2) → string from Drizzle. Wrap with Number(...) when formatting.
interface MyClaim {
  id: string;
  category: string;
  amountIdr: string | number;
  currency: string;
  description: string | null;
  status: ClaimStatus;
  submittedAt: string;
}

interface MyLeave {
  id: string;
  leaveType: string;
  startDate: string;
  endDate: string;
  dayPortion: DayPortion;
  status: ClaimStatus;
  submittedAt: string;
}

interface MyTrip {
  id: string;
  destination: string;
  startDate: string;
  endDate: string;
  isInternational: boolean;
  status: ClaimStatus;
  submittedAt: string;
}

interface RecentItem {
  kind: 'reimbursement' | 'leave' | 'travel';
  id: string;
  title: string;
  subtitle: string;
  status: ClaimStatus;
  amount?: { value: number; currency: string };
  color?: string;
  at: string;
  navigateTo: { to: string; params?: Record<string, string> };
}

interface ApprovalsReimbItem {
  id: string;
  type: string;
  amount: number;
  currency: string;
  desc: string | null;
  employee: string;
  role: string;
  at: string;
}
interface ApprovalsLeaveItem {
  id: string;
  type: string;
  employee: string;
  role: string;
  at: string;
}
interface ApprovalsTravelItem {
  id: string;
  destination: string;
  employee: string;
  role: string;
  at: string;
}
interface ApprovalsQueue {
  reimbursement: ApprovalsReimbItem[];
  leave: ApprovalsLeaveItem[];
  travel: ApprovalsTravelItem[];
}

export function HomeScreen() {
  const { user } = useAuth();
  const role = mapBackendRole(user!.role);
  const extraRoles = user!.extraRoles?.map(mapBackendRole);
  if (isAdminRole(role, extraRoles)) return <AdminHome />;
  if (isApproverRole(role, extraRoles)) return <ManagerHome />;
  return <EmployeeHome />;
}

function greeting(t: (k: string) => string) {
  const h = new Date().getHours();
  if (h < 12) return t('greetingMorning');
  if (h < 18) return t('greetingAfternoon');
  return t('greetingEvening');
}

interface ApiBalance {
  id: string;
  total: number;
  used: number;
  balance: number;
}

function useMeProfile() {
  const { user } = useAuth();
  const meQ = useQuery({
    queryKey: ['employees', 'me'],
    queryFn: () => apiFetch<ApiEmployeeMe>('/employees/me'),
  });
  return {
    displayName: meQ.data?.employee.fullName || user?.email || '—',
    subtitle: meQ.data?.employee
      ? `${meQ.data.employee.jobGrade} · ${meQ.data.employee.employmentStatus}`
      : (user?.role ?? ''),
  };
}

function EmployeeHome() {
  const t = useT();
  const lang = useLang();
  const dateFormat = useDateFormat();
  const navigate = useNavigate();
  const { displayName, subtitle } = useMeProfile();
  const { data } = useQuery({
    queryKey: ['reimbursement', 'mine'],
    queryFn: () => apiFetch<{ claims: MyClaim[] }>('/reimbursement'),
  });
  const balancesQ = useQuery({
    queryKey: ['leave', 'balances'],
    queryFn: () => apiFetch<{ balances: ApiBalance[] }>('/leave/balances'),
  });
  const leaveQ = useQuery({
    queryKey: ['leave', 'mine'],
    queryFn: () => apiFetch<{ requests: MyLeave[] }>('/leave'),
  });
  const tripsQ = useQuery({
    queryKey: ['travel', 'mine'],
    queryFn: () => apiFetch<{ trips: MyTrip[] }>('/travel'),
  });
  const catsQ = useClaimCategories();
  const cats = catsQ.data?.categories;
  const claims = data?.claims ?? [];
  const leaves = leaveQ.data?.requests ?? [];
  const trips = tripsQ.data?.trips ?? [];
  const pending = claims.filter((c) => c.status === 'pending');
  const annual = (balancesQ.data?.balances ?? []).find((b) => b.id === 'annual') ?? {
    balance: 0,
    used: 0,
    total: 0,
  };
  const recent = buildRecentFeed(claims, leaves, trips, cats, lang, dateFormat).slice(0, 5);

  return (
    <div className="space-y-6">
      <header>
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-neutral-500">
          {greeting(t)}
        </p>
        <h1 className="text-3xl font-bold tracking-[-0.01em] text-green-800">{displayName}</h1>
        <p className="mt-0.5 text-sm text-neutral-500">{subtitle}</p>
      </header>

      <section>
        <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-neutral-500">
          {t('quickActions')}
        </h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <QuickAction
            label={t('newReimbursement')}
            icon={<Receipt size={22} />}
            onClick={() => navigate({ to: '/reimbursement/new' })}
          />
          <QuickAction
            label={t('newLeave')}
            icon={<Calendar size={22} />}
            onClick={() => navigate({ to: '/leave/new' })}
          />
          <QuickAction
            label={t('newTravel')}
            icon={<Plane size={22} />}
            onClick={() => navigate({ to: '/travel/new' })}
          />
          <QuickAction
            label={t('viewPayslip')}
            icon={<Wallet size={22} />}
            onClick={() => navigate({ to: '/payslip' })}
          />
        </div>
      </section>

      <section className="grid gap-3 md:grid-cols-2">
        <StatTile
          label={t('leaveBalance')}
          value={`${annual.balance}`}
          valueSuffix={t('daysLeft')}
          sub={`${t('annualLeave')} · ${t('used')} ${annual.used}/${annual.total}`}
          icon={<Calendar className="text-info" size={28} />}
        />
        <StatTile
          label={`${t('pending')} ${t('reimbursements').toLowerCase()}`}
          value={pending.length.toString()}
          sub={
            pending.length === 0
              ? '—'
              : `${pending.length} ${pending.length === 1 ? 'claim' : 'claims'}`
          }
          icon={<Receipt className="text-info" size={28} />}
          onClick={() => navigate({ to: '/reimbursement' })}
        />
      </section>

      <section>
        <SectionHeader title={t('recent')} />
        {recent.length === 0 ? (
          <EmptyState icon={Inbox} title={t('noRecentActivity')} />
        ) : (
          <div className="space-y-2">
            {recent.map((it) => (
              <button
                key={`${it.kind}-${it.id}`}
                onClick={() => navigate(it.navigateTo as Parameters<typeof navigate>[0])}
                className="flex w-full items-center gap-3 rounded-xl border border-neutral-200 bg-white px-4 py-3 text-left transition-all duration-150 hover:border-green-200 hover:bg-green-50/30 hover:shadow-[0_4px_16px_-8px_rgba(15,110,86,0.16)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-600 focus-visible:ring-offset-2"
              >
                {it.kind === 'reimbursement' && it.color !== undefined ? (
                  <CategoryChip color={it.color} size={36} label={it.title} />
                ) : (
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-neutral-100 text-green-700">
                    {it.kind === 'leave' && <Calendar size={18} />}
                    {it.kind === 'travel' && <Plane size={18} />}
                    {it.kind === 'reimbursement' && <Receipt size={18} />}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-green-700">{it.title}</p>
                  <p className="truncate text-xs text-neutral-500">{it.subtitle}</p>
                </div>
                <div className="text-right">
                  {it.amount && (
                    <p className="text-sm font-bold text-green-700">
                      {formatAmount(it.amount.value, it.amount.currency)}
                    </p>
                  )}
                  <div className={it.amount ? 'mt-0.5' : ''}>
                    <StatusBadge status={it.status} t={t} />
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function useApprovalsQueue() {
  return useQuery({
    queryKey: ['approvals'],
    queryFn: () => apiFetch<ApprovalsQueue>('/approvals'),
  });
}

function flattenQueue(q: ApprovalsQueue | undefined) {
  if (!q) return [];
  return [
    ...q.reimbursement.map((r) => ({ kind: 'reimbursement' as const, ...r })),
    ...q.leave.map((l) => ({ kind: 'leave' as const, ...l, amount: 0, desc: l.type })),
    ...q.travel.map((tr) => ({ kind: 'travel' as const, ...tr, amount: 0, desc: tr.destination })),
  ];
}

interface ApiEmployeeRow {
  id: string;
  fullName: string;
  active: boolean;
}

function ManagerHome() {
  const t = useT();
  const dateFormat = useDateFormat();
  const navigate = useNavigate();
  const { displayName, subtitle } = useMeProfile();
  const { data, isLoading } = useApprovalsQueue();
  const teamQ = useQuery({
    queryKey: ['employees'],
    queryFn: () => apiFetch<{ employees: ApiEmployeeRow[] }>('/employees'),
  });
  const items = flattenQueue(data);
  const pending = items.length;
  const teamCount = teamQ.data?.employees.length ?? 0;

  return (
    <div className="space-y-6">
      <header>
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-neutral-500">
          {greeting(t)}
        </p>
        <h1 className="text-3xl font-bold tracking-[-0.01em] text-green-800">{displayName}</h1>
        <p className="mt-0.5 text-sm text-neutral-500">{subtitle}</p>
      </header>

      <section className="grid gap-3 md:grid-cols-2">
        <StatCard
          icon={<ClipboardList size={24} />}
          label={t('awaitingApproval')}
          value={isLoading ? '—' : pending.toString()}
          onClick={() => navigate({ to: '/approvals' })}
        />
        <StatCard
          icon={<Users size={24} />}
          label={t('team')}
          value={teamQ.isLoading ? '—' : teamCount.toString()}
          onClick={() => navigate({ to: '/team' })}
        />
      </section>

      <section>
        <SectionHeader
          title={t('pendingYou')}
          action={pending > 0 ? t('seeAll') : undefined}
          onAction={() => navigate({ to: '/approvals' })}
        />
        {isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}
        {!isLoading && items.length === 0 && (
          <EmptyState icon={ClipboardList} title={t('nothingAwaitingApproval')} />
        )}
        <div className="space-y-2">
          {items.slice(0, 3).map((a) => (
            <button
              key={a.kind + a.id}
              onClick={() => navigate({ to: '/approvals' })}
              className="flex w-full items-center gap-3 rounded-xl border border-neutral-200 bg-white px-4 py-3 text-left transition-all duration-150 hover:border-green-200 hover:bg-green-50/30 hover:shadow-[0_4px_16px_-8px_rgba(15,110,86,0.16)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-600 focus-visible:ring-offset-2"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-green-50 text-green-700">
                {a.kind === 'reimbursement' && <Receipt size={18} />}
                {a.kind === 'leave' && <Calendar size={18} />}
                {a.kind === 'travel' && <Plane size={18} />}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-green-700">{a.employee}</p>
                <p className="truncate text-xs text-neutral-500">{a.desc}</p>
              </div>
              <div className="text-right">
                {a.kind === 'reimbursement' && (a as ApprovalsReimbItem).amount > 0 && (
                  <p className="text-sm font-bold text-green-700">
                    {formatAmount(
                      (a as ApprovalsReimbItem).amount,
                      (a as ApprovalsReimbItem).currency,
                    )}
                  </p>
                )}
                <p className="text-xs text-neutral-400">{formatDate(a.at, dateFormat)}</p>
              </div>
              <ChevronRight size={18} className="text-neutral-400" />
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

function AdminHome() {
  const t = useT();
  const lang = useLang();
  const dateFormat = useDateFormat();
  const navigate = useNavigate();
  const { displayName, subtitle } = useMeProfile();
  const { data, isLoading } = useApprovalsQueue();
  const statsQ = useQuery({
    queryKey: ['employees', 'stats'],
    queryFn: () => apiFetch<ApiAdminStats>('/employees/stats'),
  });
  const catsQ = useClaimCategories();
  const items = flattenQueue(data);
  const recentItems = [...items]
    .sort((first, second) => second.at.localeCompare(first.at))
    .slice(0, 10);
  const stats = statsQ.data;
  const topCats = (catsQ.data?.categories ?? []).filter((c) => c.active).slice(0, 6);

  return (
    <div className="space-y-6">
      <header>
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-neutral-500">
          {greeting(t)}
        </p>
        <h1 className="text-3xl font-bold tracking-[-0.01em] text-green-800">{displayName}</h1>
        <p className="mt-0.5 text-sm text-neutral-500">{subtitle}</p>
      </header>

      <section className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <StatCard
          icon={<Users size={24} />}
          label={t('headcount')}
          value={statsQ.isLoading ? '—' : (stats?.headcount ?? 0).toString()}
        />
        <StatCard
          icon={<Calendar size={24} />}
          label={t('onLeaveToday')}
          value={statsQ.isLoading ? '—' : (stats?.onLeaveToday ?? 0).toString()}
          onClick={() => navigate({ to: '/admin/leave-calendar' })}
        />
        <StatCard
          icon={<Receipt size={24} />}
          label={t('pendingClaims')}
          value={statsQ.isLoading ? '—' : (stats?.pendingClaims ?? 0).toString()}
          onClick={() => navigate({ to: '/reimbursement' })}
        />
        <StatCard
          icon={<Wallet size={24} />}
          label={t('payrollRun')}
          value={stats?.payrollNext ?? '—'}
          sub={stats?.payrollStatus}
        />
      </section>

      <section>
        <SectionHeader
          title={t('awaitingApproval')}
          action={items.length > 0 ? t('seeAll') : undefined}
          onAction={() => navigate({ to: '/approvals' })}
        />
        {isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}
        {!isLoading && items.length === 0 && (
          <EmptyState icon={ClipboardList} title={t('nothingAwaitingApproval')} />
        )}
        {items.length > 0 && (
          <div className="overflow-x-auto overflow-hidden rounded-xl border border-neutral-200 bg-white">
            <table className="w-full min-w-[36rem]">
              <thead className="bg-neutral-50 text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
                <tr>
                  <th className="w-24 whitespace-nowrap px-4 py-2.5 text-left">Type</th>
                  <th className="min-w-[8rem] px-4 py-2.5 text-left">Employee</th>
                  <th className="hidden min-w-0 px-4 py-2.5 text-left md:table-cell">
                    Description
                  </th>
                  <th className="w-28 whitespace-nowrap px-4 py-2.5 text-right">Amount</th>
                  <th className="hidden w-28 whitespace-nowrap px-4 py-2.5 text-left sm:table-cell">
                    Date
                  </th>
                </tr>
              </thead>
              <tbody className="text-sm">
                {recentItems.map((a) => (
                  <tr
                    key={a.kind + a.id}
                    onClick={() => navigate({ to: '/approvals' })}
                    className="cursor-pointer border-t border-neutral-100 hover:bg-neutral-50"
                  >
                    <td className="w-24 whitespace-nowrap px-4 py-3 capitalize text-neutral-600">
                      {a.kind}
                    </td>
                    <td className="min-w-[8rem] px-4 py-3">
                      <p className="font-medium text-green-700">{a.employee}</p>
                      <p className="text-xs text-neutral-500">{a.role}</p>
                    </td>
                    <td className="hidden max-w-xs truncate px-4 py-3 text-neutral-500 md:table-cell">
                      {a.desc}
                    </td>
                    <td className="w-28 whitespace-nowrap px-4 py-3 text-right font-bold text-green-700">
                      {a.kind === 'reimbursement' && (a as ApprovalsReimbItem).amount > 0
                        ? formatAmount(
                            (a as ApprovalsReimbItem).amount,
                            (a as ApprovalsReimbItem).currency,
                          )
                        : '—'}
                    </td>
                    <td className="hidden w-28 whitespace-nowrap px-4 py-3 text-neutral-500 sm:table-cell">
                      {formatDate(a.at, dateFormat)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <SectionHeader title={t('reimbursements')} />
        <div className="grid gap-3 md:grid-cols-3">
          {topCats.map((c) => {
            const total = (data?.reimbursement ?? [])
              .filter((r) => r.type === c.code)
              .reduce((s, r) => s + r.amount, 0);
            return (
              <div
                key={c.id}
                className="flex items-center gap-3 rounded-xl border border-neutral-200 bg-white p-4"
              >
                <CategoryChip color={c.color} size={40} label={nameFor(c, lang)} />
                <div>
                  <p className="text-sm font-semibold text-green-700">{nameFor(c, lang)}</p>
                  <p className="text-xs text-neutral-500">{total > 0 ? formatIDR(total) : '—'}</p>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

function fmtDate(iso: string, dateFormat: DateFormat): string {
  return formatDate(iso, dateFormat);
}

function leaveLabel(id: string, lang: Lang): string {
  const found = LEAVE_TYPES.find((l) => l.id === id);
  return found?.label[lang] ?? id;
}

function buildRecentFeed(
  claims: MyClaim[],
  leaves: MyLeave[],
  trips: MyTrip[],
  cats: ClaimCategory[] | undefined,
  lang: Lang,
  dateFormat: DateFormat,
): RecentItem[] {
  const items: RecentItem[] = [];

  for (const c of claims) {
    const cat = findByCode(cats, c.category);
    const label = nameFor(cat, lang) !== '—' ? nameFor(cat, lang) : c.category;
    items.push({
      kind: 'reimbursement',
      id: c.id,
      title: label,
      subtitle: c.description ?? '—',
      status: c.status,
      amount: { value: Number(c.amountIdr), currency: c.currency },
      color: cat?.color,
      at: c.submittedAt,
      navigateTo: { to: '/reimbursement/$id', params: { id: c.id } },
    });
  }

  for (const l of leaves) {
    items.push({
      kind: 'leave',
      id: l.id,
      title: leaveLabel(l.leaveType, lang),
      subtitle: `${fmtDate(l.startDate, dateFormat)} → ${fmtDate(l.endDate, dateFormat)}${l.dayPortion !== 'full' ? ' · ½' : ''}`,
      status: l.status,
      at: l.submittedAt,
      navigateTo: { to: '/leave' },
    });
  }

  for (const tr of trips) {
    items.push({
      kind: 'travel',
      id: tr.id,
      title: tr.destination,
      subtitle: `${fmtDate(tr.startDate, dateFormat)} → ${fmtDate(tr.endDate, dateFormat)} · ${tr.isInternational ? 'International' : 'Domestic'}`,
      status: tr.status,
      at: tr.submittedAt,
      navigateTo: { to: '/travel' },
    });
  }

  return items.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
}

function QuickAction({
  label,
  icon,
  onClick,
}: {
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="group flex flex-col items-start gap-3 rounded-xl border border-neutral-200 bg-white p-4 text-left shadow-sm transition-all duration-150 hover:-translate-y-0.5 hover:border-green-200 hover:shadow-[0_8px_24px_-12px_rgba(15,110,86,0.18)] active:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-600 focus-visible:ring-offset-2"
    >
      <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-green-700 text-white transition-colors group-hover:bg-green-800">
        {icon}
      </div>
      <span className="text-sm font-semibold text-green-800">{label}</span>
    </button>
  );
}

interface StatTileProps {
  label: string;
  value: string;
  valueSuffix?: string;
  sub?: string;
  icon: React.ReactNode;
  onClick?: () => void;
}
function StatTile({ label, value, valueSuffix, sub, icon, onClick }: StatTileProps) {
  const interactive = Boolean(onClick);
  return (
    <button
      onClick={onClick}
      disabled={!interactive}
      className={[
        'flex w-full items-start justify-between gap-4 rounded-xl border border-neutral-200 bg-white p-5 text-left transition-all duration-150',
        'disabled:cursor-default',
        interactive
          ? 'enabled:hover:-translate-y-0.5 enabled:hover:border-green-200 enabled:hover:shadow-[0_8px_24px_-12px_rgba(15,110,86,0.18)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-600 focus-visible:ring-offset-2'
          : '',
      ].join(' ')}
    >
      <div className="min-w-0">
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-neutral-500">
          {label}
        </p>
        <p className="mt-1.5 text-3xl font-bold tracking-tight text-green-800">
          {value}
          {valueSuffix && (
            <span className="ml-1 text-sm font-medium text-neutral-500">{valueSuffix}</span>
          )}
        </p>
        {sub && <p className="mt-0.5 text-sm text-neutral-500">{sub}</p>}
      </div>
      <span className="shrink-0">{icon}</span>
    </button>
  );
}

function SectionHeader({
  title,
  action,
  onAction,
}: {
  title: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <div className="mb-3 flex items-baseline justify-between">
      <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">{title}</h2>
      {action && (
        <button onClick={onAction} className="text-xs font-medium text-info hover:underline">
          {action}
        </button>
      )}
    </div>
  );
}

function StatCard({
  icon,
  label,
  value,
  sub,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  sub?: string;
  onClick?: () => void;
}) {
  const interactive = Boolean(onClick);
  return (
    <button
      onClick={onClick}
      disabled={!interactive}
      className={[
        'flex items-center gap-4 rounded-xl border border-neutral-200 bg-white p-5 text-left transition-all duration-150',
        'disabled:cursor-default',
        interactive
          ? 'enabled:hover:-translate-y-0.5 enabled:hover:border-green-200 enabled:hover:shadow-[0_8px_24px_-12px_rgba(15,110,86,0.18)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-600 focus-visible:ring-offset-2'
          : '',
      ].join(' ')}
    >
      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-green-50 text-green-700">
        {icon}
      </div>
      <div className="min-w-0">
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-neutral-500">
          {label}
        </p>
        <p className="mt-0.5 text-2xl font-bold tracking-tight text-green-800">{value}</p>
        {sub && <p className="text-xs capitalize text-success">{sub}</p>}
      </div>
    </button>
  );
}
