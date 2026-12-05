import { createRoute, redirect } from '@tanstack/react-router';
import { adminLayoutRoute } from '../router';
import { AdminFeedback } from '@/screens/admin/reports/admin-feedback';
import { AdminUpgradePlans } from '@/screens/admin/reports/admin-upgrade-plans';
import { AdminUpgradePlanDetail } from '@/screens/admin/reports/admin-upgrade-plan-detail';
import { AdminPermissions } from '@/screens/admin/reports/admin-permissions';
import { AdminLeaveReport } from '@/screens/admin/reports/admin-leave-report';
import { AdminLeaveBalanceReport } from '@/screens/admin/reports/admin-leave-balance-report';
import { AdminReimbursementReport } from '@/screens/admin/reports/admin-reimbursement-report';
import { AdminTravelReport } from '@/screens/admin/reports/admin-travel-report';
import { AdminDashboard } from '@/screens/admin/reports/admin-dashboard';
import { AdminLeaveCalendar } from '@/screens/admin/reports/admin-leave-calendar';
import { AdminCalendarSync } from '@/screens/admin/reports/admin-calendar-sync';

// /admin/reports is retired (the generic reimbursement-only landing was removed).
// Redirect any old links straight to the dedicated reimbursement report.
export const adminReportsRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/reports',
  beforeLoad: () => {
    throw redirect({ to: '/admin/reimbursement-report' });
  },
});

export const adminFeedbackRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/feedback',
  component: AdminFeedback,
});

export const adminUpgradePlansRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/upgrade-plans',
  component: AdminUpgradePlans,
});

export const adminUpgradePlanDetailRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/upgrade-plans/$id',
  component: AdminUpgradePlanDetail,
});

export const adminPermissionsRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/permissions',
  beforeLoad: ({ context }) => {
    if (!context.auth.hasRoute('admin.permissions')) throw redirect({ to: '/home' });
  },
  component: AdminPermissions,
});

export const adminLeaveReportRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/reports/leave',
  component: AdminLeaveReport,
});

export const adminLeaveBalanceReportRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/reports/leave-balance',
  component: AdminLeaveBalanceReport,
});

export const adminReimbursementReportRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/reimbursement-report',
  component: AdminReimbursementReport,
});

export const adminTravelReportRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/travel-report',
  component: AdminTravelReport,
});

export const adminDashboardRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/dashboard',
  component: AdminDashboard,
});

export const adminCalendarSyncRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/calendar-sync',
  component: AdminCalendarSync,
});

export const adminLeaveCalendarRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/leave-calendar',
  component: AdminLeaveCalendar,
});
