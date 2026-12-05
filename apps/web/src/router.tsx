import { useEffect } from 'react';
import {
  Outlet,
  RouterProvider,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  redirect,
} from '@tanstack/react-router';
import type { AuthCtx } from '@/providers/auth';
import { AppShell } from '@/components/app-shell';
import { loginRoute, googleSuccessRoute } from './routes/auth';
import { indexRoute, homeRoute } from './routes/home';
import { reimbListRoute, reimbNewRoute, reimbDetailRoute } from './routes/reimbursement';
import { leaveRoute, leaveNewRoute, leaveAuditRoute, leaveDetailRoute } from './routes/leave';
import { travelRoute, travelNewRoute, travelDetailRoute } from './routes/travel';
import {
  payslipRoute,
  teamRoute,
  approvalsRoute,
  profileRoute,
  changePasswordRoute,
  accountRoute,
  feedbackRoute,
  myCalendarSyncRoute,
} from './routes/employee';
import {
  helpEmployeeRoute,
  helpManagerRoute,
  helpAdminRoute,
  interviewerMyInterviewsRoute,
} from './routes/help';
import { adminInviteRoute } from './routes/admin-invite';
import { adminEmployeesRoute, adminEmployeesImportRoute } from './routes/admin-employee';
import {
  adminJobGradesRoute,
  adminCostCentersRoute,
  adminClaimCategoriesRoute,
  adminPerDiemRatesRoute,
  adminExchangeRatesRoute,
  adminLeavePolicyRoute,
  adminWorkflowsRoute,
  adminUnassignedApprovalsRoute,
  adminHolidaysRoute,
  adminOrgSettingsRoute,
  adminNotificationsRoute,
  adminEmailFilterRoute,
  adminLlmConfigRoute,
} from './routes/admin-settings';
import {
  adminPayrollCountriesRoute,
  adminPayrollConstantsRoute,
  adminPayrollBracketsRoute,
  adminPayrollComponentsRoute,
  adminPayrollProfilesRoute,
  adminPayrollRunsRoute,
  adminPayrollRunDetailRoute,
  adminPayrollSettingsRoute,
} from './routes/admin-payroll';
import { adminSalaryAuditRoute, adminOutboundAuditRoute } from './routes/admin-audit';
import { adminLeaveAuditRoute } from './routes/admin-leave';
import {
  adminJobOpeningsRoute,
  adminCandidatesRoute,
  adminCandidateDetailRoute,
  adminInterviewsRoute,
  adminInterviewFeedbackRoute,
  adminPipelineRoute,
  adminRoundTemplatesRoute,
} from './routes/admin-recruitment';
import {
  adminReportsRoute,
  adminLeaveReportRoute,
  adminLeaveBalanceReportRoute,
  adminFeedbackRoute,
  adminUpgradePlansRoute,
  adminUpgradePlanDetailRoute,
  adminPermissionsRoute,
  adminReimbursementReportRoute,
  adminTravelReportRoute,
  adminDashboardRoute,
  adminCalendarSyncRoute,
  adminLeaveCalendarRoute,
} from './routes/admin-reports';

interface RouterContext {
  auth: AuthCtx;
}

export const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: () => <Outlet />,
});

// Authenticated layout — sidebar + bottom-nav + Outlet. Anything signed-out
// gets bounced to /login.
export const appLayoutRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: '_app',
  beforeLoad: ({ context, location }) => {
    if (!context.auth.user) {
      throw redirect({ to: '/login', search: { redirect: location.href } });
    }
  },
  component: AppShell,
});

// Admin layout — same shell, but redirects users without any admin route access to /home.
export const adminLayoutRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  id: '_admin',
  beforeLoad: ({ context }) => {
    const { hasRoute } = context.auth;
    const hasAnyAdmin =
      hasRoute('admin.employees') ||
      hasRoute('admin.payroll.runs') ||
      hasRoute('admin.jobOpenings') ||
      hasRoute('admin.reports') ||
      hasRoute('admin.notifications') ||
      hasRoute('admin.emailFilter');
    if (!hasAnyAdmin) throw redirect({ to: '/home' });
  },
  component: () => <Outlet />,
});

const routeTree = rootRoute.addChildren([
  loginRoute,
  googleSuccessRoute,
  appLayoutRoute.addChildren([
    indexRoute,
    homeRoute,
    reimbListRoute,
    reimbNewRoute,
    reimbDetailRoute,
    leaveRoute,
    leaveNewRoute,
    leaveAuditRoute,
    leaveDetailRoute,
    travelRoute,
    travelNewRoute,
    travelDetailRoute,
    payslipRoute,
    teamRoute,
    approvalsRoute,
    profileRoute,
    changePasswordRoute,
    accountRoute,
    helpEmployeeRoute,
    helpManagerRoute,
    helpAdminRoute,
    feedbackRoute,
    myCalendarSyncRoute,
    interviewerMyInterviewsRoute,
    adminLayoutRoute.addChildren([
      adminEmployeesRoute,
      adminEmployeesImportRoute,
      adminInviteRoute,
      adminJobGradesRoute,
      adminCostCentersRoute,
      adminClaimCategoriesRoute,
      adminPerDiemRatesRoute,
      adminExchangeRatesRoute,
      adminLeavePolicyRoute,
      adminWorkflowsRoute,
      adminUnassignedApprovalsRoute,
      adminHolidaysRoute,
      adminOrgSettingsRoute,
      adminNotificationsRoute,
      adminEmailFilterRoute,
      adminLlmConfigRoute,
      adminPayrollCountriesRoute,
      adminPayrollConstantsRoute,
      adminPayrollBracketsRoute,
      adminPayrollComponentsRoute,
      adminPayrollProfilesRoute,
      adminPayrollRunsRoute,
      adminPayrollRunDetailRoute,
      adminPayrollSettingsRoute,
      adminSalaryAuditRoute,
      adminLeaveAuditRoute,
      adminOutboundAuditRoute,
      adminJobOpeningsRoute,
      adminCandidatesRoute,
      adminCandidateDetailRoute,
      adminInterviewsRoute,
      adminInterviewFeedbackRoute,
      adminPipelineRoute,
      adminRoundTemplatesRoute,
      adminReportsRoute,
      adminLeaveReportRoute,
      adminLeaveBalanceReportRoute,
      adminFeedbackRoute,
      adminUpgradePlansRoute,
      adminUpgradePlanDetailRoute,
      adminPermissionsRoute,
      adminReimbursementReportRoute,
      adminTravelReportRoute,
      adminDashboardRoute,
      adminCalendarSyncRoute,
      adminLeaveCalendarRoute,
    ]),
  ]),
]);

export const router = createRouter({
  routeTree,
  context: { auth: undefined! },
  defaultPreload: 'intent',
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

export function AppRouter({ auth }: { auth: AuthCtx }) {
  useEffect(() => {
    void router.invalidate();
  }, [auth.user]);
  return <RouterProvider router={router} context={{ auth }} />;
}
