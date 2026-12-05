import { useState, useEffect, useCallback } from 'react';
import { Outlet, Link, useRouterState } from '@tanstack/react-router';
import {
  Home as HomeIcon,
  Receipt,
  Calendar,
  Wallet,
  Inbox,
  Users,
  User as UserIcon,
  LogOut,
  Plane,
  UsersRound,
  Banknote,
  UserPlus,
  ChevronDown,
  Briefcase,
  MessageSquare,
  BarChart3,
  ShieldCheck,
  LayoutDashboard,
  ListChecks,
  FileText,
  Activity,
  Settings,
  Building2,
  Bell,
  Menu,
  X,
} from 'lucide-react';
import { isRecruitmentLifecycleV2Enabled } from '@/lib/feature-flags';
import type { LucideIcon } from 'lucide-react';
import { useAuth } from '@/providers/auth';
import { useT, useSetLang, useLang } from '@/providers/ui-prefs';
import { useOrgSettings } from '@/lib/org-settings';
import type { Lang } from '@/lib/i18n';
import { FeatureGuideChat } from '@/components/feature-guide-chat';

/**
 * Frontend role mirrors the backend AppRole exactly.
 * Never collapse roles — the backend enforces fine-grained access and the UI
 * should only show tabs/actions the user can actually reach.
 */
export type Role =
  | 'employee'
  | 'manager'
  | 'hr'
  | 'director'
  | 'system_admin'
  | 'finance'
  | 'interviewer';

/**
 * Checks whether the user holds any of the target roles, considering primary + extra roles.
 * Mirrors backend `[user.role, ...user.extraRoles]` union used by RolesGuard.
 */
export function hasRole(primary: Role, extra: Role[] | undefined, ...targetRoles: Role[]): boolean {
  const effective = [primary, ...(extra ?? [])];
  return targetRoles.some((target) => effective.includes(target));
}

/** Roles that see the admin dashboard and can manage employees. */
export function isAdminRole(role: Role, extra?: Role[]): boolean {
  return hasRole(role, extra, 'hr', 'system_admin');
}

/** Roles that can approve leave/reimbursement/travel requests. */
export function isApproverRole(role: Role, extra?: Role[]): boolean {
  return hasRole(role, extra, 'manager', 'director', 'hr', 'system_admin');
}

/** Roles that can invite employees and manage org config. */
export function isOrgConfigRole(role: Role, extra?: Role[]): boolean {
  return hasRole(role, extra, 'hr', 'director', 'system_admin');
}

const VALID_ROLES = new Set<Role>([
  'employee',
  'manager',
  'hr',
  'director',
  'system_admin',
  'finance',
  'interviewer',
]);

export function mapBackendRole(role: string): Role {
  if (VALID_ROLES.has(role as Role)) return role as Role;
  return 'employee';
}

interface SubTab {
  id: string;
  routeKey: string;
  to: string;
  label: string;
  icon: LucideIcon;
  // Optional gate: when false, the entry is hidden even if the user has the
  // route permission. Used to keep WIP nav items behind feature flags.
  flagEnabled?: () => boolean;
}

interface Tab {
  id: string;
  routeKey: string;
  to: string;
  match: (path: string) => boolean;
  label: string;
  icon: LucideIcon;
  children?: readonly SubTab[];
}

function isPayrollHubPath(p: string): boolean {
  return (
    p.startsWith('/admin/payroll/runs') ||
    p.startsWith('/admin/payroll/profiles') ||
    p.startsWith('/admin/payroll/settings') ||
    p.startsWith('/admin/audit/salary')
  );
}

function isRecruitmentPath(p: string): boolean {
  return (
    p.startsWith('/admin/job-openings') ||
    p.startsWith('/admin/candidates') ||
    p.startsWith('/admin/interviews') ||
    p.startsWith('/admin/pipeline') ||
    p.startsWith('/admin/round-templates')
  );
}

const FULL_NAV: readonly Tab[] = [
  {
    id: 'home',
    routeKey: 'home',
    to: '/home',
    match: (p) => p === '/home' || p === '/',
    label: 'home',
    icon: HomeIcon,
  },
  {
    id: 'admin-dashboard',
    routeKey: 'admin.employees',
    to: '/admin/dashboard',
    match: (p) => p === '/admin/dashboard' || p === '/admin/leave-calendar',
    label: 'employeeDashboard',
    icon: LayoutDashboard,
    children: [
      {
        id: 'admin-dashboard-overview',
        routeKey: 'admin.employees',
        to: '/admin/dashboard',
        label: 'employeeDashboard',
        icon: LayoutDashboard,
      },
      {
        id: 'leave-calendar',
        routeKey: 'admin.employees',
        to: '/admin/leave-calendar',
        label: 'leaveCalendar',
        icon: Calendar,
      },
    ],
  },
  {
    id: 'employees',
    routeKey: 'admin.employees',
    to: '/admin/employees',
    match: (p) => p.startsWith('/admin/employees'),
    label: 'employeeDirectory',
    icon: UsersRound,
  },
  {
    id: 'recruitment',
    routeKey: 'admin.jobOpenings',
    to: '/admin/job-openings',
    match: isRecruitmentPath,
    label: 'recruitment',
    icon: UserPlus,
    children: [
      {
        id: 'job-openings',
        routeKey: 'admin.jobOpenings',
        to: '/admin/job-openings',
        label: 'jobOpenings',
        icon: Briefcase,
      },
      {
        id: 'candidates',
        routeKey: 'admin.candidates',
        to: '/admin/candidates',
        label: 'candidates',
        icon: Users,
      },
      {
        id: 'interviews',
        routeKey: 'admin.interviews',
        to: '/admin/interviews',
        label: 'interviews',
        icon: MessageSquare,
      },
      {
        id: 'pipeline',
        routeKey: 'admin.pipeline',
        to: '/admin/pipeline',
        label: 'pipeline',
        icon: BarChart3,
      },
      {
        id: 'round-templates',
        routeKey: 'admin.roundTemplates',
        to: '/admin/round-templates',
        label: 'roundTemplates',
        icon: ListChecks,
        flagEnabled: isRecruitmentLifecycleV2Enabled,
      },
    ],
  },
  {
    id: 'reimb',
    routeKey: 'reimbursement',
    to: '/reimbursement',
    match: (p) => p.startsWith('/reimbursement'),
    label: 'reimbursement',
    icon: Receipt,
  },
  {
    id: 'leave',
    routeKey: 'leave',
    to: '/leave',
    match: (p) => p.startsWith('/leave'),
    label: 'leave',
    icon: Calendar,
  },
  {
    id: 'travel',
    routeKey: 'travel',
    to: '/travel',
    match: (p) => p.startsWith('/travel'),
    label: 'travel',
    icon: Plane,
  },
  {
    id: 'payslip',
    routeKey: 'payslip',
    to: '/payslip',
    match: (p) => p === '/payslip',
    label: 'payslip',
    icon: Wallet,
  },
  {
    id: 'approvals',
    routeKey: 'approvals',
    to: '/approvals',
    match: (p) => p.startsWith('/approvals'),
    label: 'approvals',
    icon: Inbox,
  },
  {
    id: 'my-interviews',
    routeKey: 'interviewer.myInterviews',
    to: '/interviewer/my-interviews',
    match: (p) => p.startsWith('/interviewer/my-interviews'),
    label: 'myInterviews',
    icon: MessageSquare,
  },
  {
    id: 'team',
    routeKey: 'team',
    to: '/team',
    match: (p) => p === '/team',
    label: 'team',
    icon: Users,
  },
  {
    id: 'payroll',
    routeKey: 'admin.payroll.runs',
    to: '/admin/payroll/runs',
    match: isPayrollHubPath,
    label: 'payroll',
    icon: Banknote,
  },
  {
    id: 'org-settings',
    routeKey: 'admin.orgSettings',
    to: '/admin/org-settings',
    match: (p) => p.startsWith('/admin/org-settings'),
    label: 'organizationBranding',
    icon: Building2,
  },
  {
    id: 'notifications',
    routeKey: 'admin.notifications',
    to: '/admin/notifications',
    match: (p) => p.startsWith('/admin/notifications'),
    label: 'notificationCenter',
    icon: Bell,
  },
  {
    id: 'permissions',
    routeKey: 'admin.permissions',
    to: '/admin/permissions',
    match: (p) => p.startsWith('/admin/permissions'),
    label: 'rolePermissions',
    icon: ShieldCheck,
  },
  {
    id: 'reports',
    routeKey: 'admin.reports',
    to: '/admin/reimbursement-report',
    match: (p) =>
      p.startsWith('/admin/reports') ||
      p.startsWith('/admin/reimbursement-report') ||
      p.startsWith('/admin/travel-report') ||
      p.startsWith('/admin/audit/outbound'),
    label: 'reports',
    icon: FileText,
    children: [
      {
        id: 'admin-reimbursement-report',
        routeKey: 'admin.reports',
        to: '/admin/reimbursement-report',
        label: 'reimbursementReport',
        icon: Receipt,
      },
      {
        id: 'admin-travel-report',
        routeKey: 'admin.reports',
        to: '/admin/travel-report',
        label: 'travelReport',
        icon: Plane,
      },
      {
        id: 'admin-leave-report',
        routeKey: 'admin.reports',
        to: '/admin/reports/leave',
        label: 'leaveReport',
        icon: Calendar,
      },
      {
        id: 'admin-leave-balance-report',
        routeKey: 'admin.reports',
        to: '/admin/reports/leave-balance',
        label: 'leaveBalanceReport',
        icon: Wallet,
      },
      {
        id: 'admin-outbound-audit',
        routeKey: 'admin.audit.outbound',
        to: '/admin/audit/outbound',
        label: 'outboundRequestAudit',
        icon: Activity,
      },
    ],
  },
  {
    id: 'account',
    routeKey: 'account',
    to: '/account',
    match: (p) => p.startsWith('/account'),
    label: 'accountSettings',
    icon: Settings,
  },
  {
    id: 'profile',
    routeKey: 'profile',
    to: '/profile',
    match: (p) =>
      (p.startsWith('/profile') && !p.startsWith('/account')) ||
      (p.startsWith('/admin') &&
        !p.startsWith('/admin/dashboard') &&
        !p.startsWith('/admin/leave-calendar') &&
        !p.startsWith('/admin/employees') &&
        !p.startsWith('/admin/permissions') &&
        !p.startsWith('/admin/reports') &&
        !p.startsWith('/admin/reimbursement-report') &&
        !p.startsWith('/admin/travel-report') &&
        !p.startsWith('/admin/audit/outbound') &&
        !p.startsWith('/admin/org-settings') &&
        !p.startsWith('/admin/notifications') &&
        !isPayrollHubPath(p) &&
        !isRecruitmentPath(p)) ||
      p.startsWith('/help'),
    label: 'more',
    icon: UserIcon,
  },
];

/**
 * Checks if a path matches a navigation target exactly or as a direct child route.
 * Used for navigation child highlighting to avoid prefix matching issues
 * (e.g., /admin/reports/leave-balance should NOT match /admin/reports/leave).
 */
function matchesNavPath(path: string, to: string): boolean {
  return path === to || path.startsWith(`${to}/`);
}

function isChildVisible(child: SubTab, hasRoute: (key: string) => boolean): boolean {
  if (!hasRoute(child.routeKey)) return false;
  if (child.flagEnabled && !child.flagEnabled()) return false;
  return true;
}

export function visibleTabs(hasRoute: (key: string) => boolean): Tab[] {
  return FULL_NAV.filter((tab) => {
    if (tab.children) return tab.children.some((child) => isChildVisible(child, hasRoute));
    return hasRoute(tab.routeKey);
  }).map((tab) => {
    if (!tab.children) return tab;
    return { ...tab, children: tab.children.filter((child) => isChildVisible(child, hasRoute)) };
  });
}

function SidebarItem({
  tab,
  path,
  t,
  onNavigate,
}: {
  tab: Tab;
  path: string;
  t: (key: string) => string;
  onNavigate?: () => void;
}) {
  const isActive = tab.match(path);
  const [expanded, setExpanded] = useState(isActive);
  const Ic = tab.icon;

  if (!tab.children) {
    return (
      <Link
        to={tab.to}
        onClick={onNavigate}
        className={[
          'flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium',
          isActive
            ? 'bg-green-700 text-white'
            : 'text-neutral-600 hover:bg-neutral-100 hover:text-green-700',
        ].join(' ')}
      >
        <Ic size={18} strokeWidth={isActive ? 2.2 : 1.8} />
        {t(tab.label)}
      </Link>
    );
  }

  return (
    <div>
      <button
        onClick={() => setExpanded((prev) => !prev)}
        className={[
          'flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium',
          isActive
            ? 'bg-green-50 text-green-700'
            : 'text-neutral-600 hover:bg-neutral-100 hover:text-green-700',
        ].join(' ')}
      >
        <Ic size={18} strokeWidth={isActive ? 2.2 : 1.8} />
        <span className="flex-1 text-start">{t(tab.label)}</span>
        <ChevronDown
          size={14}
          className={['transition-transform duration-200', expanded ? 'rotate-180' : ''].join(' ')}
        />
      </button>
      {expanded && (
        <div className="ms-3 mt-0.5 space-y-0.5 border-s border-neutral-200 ps-3">
          {tab.children.map((child) => {
            const ChildIc = child.icon;
            const childActive = matchesNavPath(path, child.to);
            return (
              <Link
                key={child.id}
                to={child.to}
                onClick={onNavigate}
                className={[
                  'flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px] font-medium',
                  childActive
                    ? 'bg-green-700 text-white'
                    : 'text-neutral-500 hover:bg-neutral-100 hover:text-green-700',
                ].join(' ')}
              >
                <ChildIc size={15} strokeWidth={childActive ? 2.2 : 1.7} />
                {t(child.label)}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ─── Mobile slide-in sidebar ─── */

function MobileSidebar({
  open,
  onClose,
  tabs,
  path,
  t,
  user,
  lang,
  setLang,
  signOut,
  orgSettings,
}: {
  open: boolean;
  onClose: () => void;
  tabs: Tab[];
  path: string;
  t: (key: string) => string;
  user: { email: string; role: string };
  lang: string;
  setLang: (l: Lang) => void;
  signOut: () => void;
  orgSettings: { logoUrl?: string | null; companyName?: string | null } | undefined;
}) {
  // Lock body scroll when open
  useEffect(() => {
    if (open) {
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = '';
      };
    }
  }, [open]);

  return (
    <>
      {/* Scrim */}
      <div
        className={[
          'fixed inset-0 z-50 bg-black/40 transition-opacity duration-300 lg:hidden',
          open ? 'opacity-100' : 'pointer-events-none opacity-0',
        ].join(' ')}
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Sidebar panel */}
      <aside
        className={[
          'fixed inset-y-0 left-0 z-50 flex w-72 flex-col bg-white shadow-xl transition-transform duration-300 ease-in-out lg:hidden',
          open ? 'translate-x-0' : '-translate-x-full',
        ].join(' ')}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-neutral-200 px-4 py-4">
          <div className="flex items-center gap-3">
            {orgSettings?.logoUrl && (
              <img
                src={orgSettings.logoUrl}
                alt={orgSettings.companyName ?? 'Logo'}
                className="h-9 w-9 shrink-0 rounded-lg object-contain"
              />
            )}
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-widest text-neutral-400">
                HR Portal
              </p>
              <h2 className="text-lg font-bold tracking-tight text-green-700">
                {orgSettings?.companyName ?? 'Your Company'}
              </h2>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-neutral-500 hover:bg-neutral-100"
            aria-label="Close menu"
          >
            <X size={20} />
          </button>
        </div>

        {/* Nav items — scrollable */}
        <nav className="flex-1 space-y-1 overflow-y-auto p-3">
          {tabs.map((tab) => (
            <SidebarItem key={tab.id} tab={tab} path={path} t={t} onNavigate={onClose} />
          ))}
        </nav>

        {/* Footer: user info, language, sign-out */}
        <div className="border-t border-neutral-200 p-3">
          <div className="mb-3 rounded-lg bg-neutral-50 p-3">
            <p className="truncate text-xs font-medium text-green-700">{user.email}</p>
            <p className="text-[10px] uppercase tracking-wide text-neutral-500">{user.role}</p>
          </div>
          <div className="mb-3 flex gap-2">
            {(['en', 'id', 'vi'] as const).map((l) => (
              <button
                key={l}
                onClick={() => setLang(l)}
                className={[
                  'flex-1 rounded-md border px-2 py-1 text-[11px] font-semibold uppercase',
                  lang === l
                    ? 'border-green-700 bg-green-700 text-white'
                    : 'border-neutral-200 text-neutral-600 hover:bg-neutral-50',
                ].join(' ')}
              >
                {l}
              </button>
            ))}
          </div>
          <button
            onClick={() => {
              signOut();
              onClose();
            }}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs font-semibold text-neutral-700 hover:bg-neutral-50"
          >
            <LogOut size={14} /> {t('signOut')}
          </button>
        </div>
      </aside>
    </>
  );
}

export function AppShell() {
  const { user, signOut, hasRoute } = useAuth();
  const t = useT();
  const lang = useLang();
  const setLang = useSetLang();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const { data: orgSettings } = useOrgSettings();
  const [mobileOpen, setMobileOpen] = useState(false);
  const closeMobile = useCallback(() => setMobileOpen(false), []);

  // Close sidebar on route change (handles browser back/forward too)
  useEffect(() => {
    setMobileOpen(false);
  }, [path]);

  if (!user) return null;

  const tabs = visibleTabs(hasRoute);

  return (
    <div className="flex min-h-screen bg-neutral-50 text-neutral-900">
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col overflow-y-auto bg-white shadow-[2px_0_24px_-12px_rgba(15,110,86,0.12)] lg:flex">
        <div className="border-b border-neutral-100 px-5 py-5">
          <div className="flex items-center gap-3">
            {orgSettings?.logoUrl ? (
              <img
                src={orgSettings.logoUrl}
                alt={orgSettings.companyName ?? 'Logo'}
                className="h-10 w-10 shrink-0 rounded-lg object-contain"
              />
            ) : (
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-green-700 text-base font-bold text-white">
                {(orgSettings?.companyName ?? 'Your Company').charAt(0)}
              </span>
            )}
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-neutral-400">
                HR Portal
              </p>
              <h2 className="mt-0.5 truncate text-lg font-bold tracking-tight text-green-800">
                {orgSettings?.companyName ?? 'Your Company'}
              </h2>
            </div>
          </div>
        </div>
        <nav className="flex-1 space-y-1 p-3">
          {tabs.map((tab) => (
            <SidebarItem key={tab.id} tab={tab} path={path} t={t} />
          ))}
        </nav>

        <div className="border-t border-neutral-100 p-3">
          <div className="mb-3 rounded-lg bg-neutral-50 p-3">
            <p className="truncate text-xs font-medium text-green-800">{user.email}</p>
            <p className="text-[10px] uppercase tracking-wide text-neutral-500">{user.role}</p>
          </div>
          <div
            role="group"
            aria-label="Language"
            className="mb-3 inline-flex w-full rounded-full bg-neutral-100 p-0.5"
          >
            {(['en', 'id', 'vi'] as const).map((l) => {
              const active = lang === l;
              return (
                <button
                  key={l}
                  aria-pressed={active}
                  aria-label={`Language: ${l.toUpperCase()}`}
                  onClick={() => setLang(l)}
                  className={[
                    'flex-1 rounded-full px-2 py-1 text-[11px] font-semibold uppercase tracking-wide transition-colors',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-600',
                    active
                      ? 'bg-white text-green-800 shadow-sm'
                      : 'text-neutral-500 hover:text-neutral-800',
                  ].join(' ')}
                >
                  {l}
                </button>
              );
            })}
          </div>
          <button
            onClick={() => void signOut()}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs font-semibold text-neutral-700 transition-colors hover:bg-neutral-50 hover:text-green-800"
          >
            <LogOut size={14} /> {t('signOut')}
          </button>
        </div>
      </aside>

      {/* Mobile sidebar overlay */}
      <MobileSidebar
        open={mobileOpen}
        onClose={closeMobile}
        tabs={tabs}
        path={path}
        t={t}
        user={user}
        lang={lang}
        setLang={setLang}
        signOut={() => void signOut()}
        orgSettings={orgSettings}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-neutral-100 bg-white px-4 py-3 shadow-[0_2px_12px_-8px_rgba(15,110,86,0.10)] lg:hidden">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setMobileOpen(true)}
              className="rounded-lg p-1.5 text-neutral-600 hover:bg-neutral-100"
              aria-label="Open menu"
            >
              <Menu size={22} />
            </button>
            <div className="flex items-center gap-2.5">
              {orgSettings?.logoUrl && (
                <img
                  src={orgSettings.logoUrl}
                  alt={orgSettings.companyName ?? 'Logo'}
                  className="h-8 w-8 shrink-0 rounded-md object-contain"
                />
              )}
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-widest text-neutral-400">
                  HR Portal
                </p>
                <h2 className="text-base font-bold tracking-tight text-green-700">
                  {orgSettings?.companyName ?? 'Your Company'}
                </h2>
              </div>
            </div>
          </div>
        </header>

        <main className="flex-1 px-4 py-5 lg:px-10 lg:py-8">
          <div className="mx-auto max-w-5xl">
            <Outlet />
          </div>
        </main>
      </div>
      <FeatureGuideChat />
    </div>
  );
}
