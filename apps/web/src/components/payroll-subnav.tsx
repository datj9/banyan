import { Link, useRouterState } from '@tanstack/react-router';
import { PlayCircle, Users, CreditCard, Shield } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useT } from '@/providers/ui-prefs';

interface Tab {
  to: string;
  labelKey: string;
  icon: LucideIcon;
  match: (p: string) => boolean;
}

const TABS: readonly Tab[] = [
  {
    to: '/admin/payroll/runs',
    labelKey: 'payrollRuns',
    icon: PlayCircle,
    match: (p) => p.startsWith('/admin/payroll/runs'),
  },
  {
    to: '/admin/payroll/profiles',
    labelKey: 'employeePayrollProfiles',
    icon: Users,
    match: (p) => p.startsWith('/admin/payroll/profiles'),
  },
  {
    to: '/admin/payroll/settings',
    labelKey: 'bankSettings',
    icon: CreditCard,
    match: (p) => p.startsWith('/admin/payroll/settings'),
  },
  {
    to: '/admin/audit/salary',
    labelKey: 'salaryAccessLog',
    icon: Shield,
    match: (p) => p.startsWith('/admin/audit/salary'),
  },
];

export function PayrollSubNav() {
  const t = useT();
  const path = useRouterState({ select: (s) => s.location.pathname });
  return (
    <nav className="-mx-1 flex flex-wrap gap-1 overflow-x-auto rounded-xl border border-neutral-200 bg-white p-1">
      {TABS.map((tab) => {
        const Ic = tab.icon;
        const active = tab.match(path);
        return (
          <Link
            key={tab.to}
            to={tab.to}
            className={[
              'flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold whitespace-nowrap',
              active ? 'bg-green-700 text-white' : 'text-neutral-600 hover:bg-neutral-50',
            ].join(' ')}
          >
            <Ic size={14} strokeWidth={active ? 2.2 : 1.8} />
            {t(tab.labelKey)}
          </Link>
        );
      })}
    </nav>
  );
}
