import { createRoute } from '@tanstack/react-router';
import { adminLayoutRoute } from '../router';
import { AdminJobGrades } from '@/screens/admin/settings/admin-job-grades';
import { AdminCostCenters } from '@/screens/admin/settings/admin-cost-centers';
import { AdminClaimCategories } from '@/screens/admin/settings/admin-claim-categories';
import { AdminPerDiemRates } from '@/screens/admin/settings/admin-per-diem-rates';
import { AdminExchangeRates } from '@/screens/admin/settings/admin-exchange-rates';
import { AdminLeavePolicy } from '@/screens/admin/settings/admin-leave-policy';
import { AdminWorkflows } from '@/screens/admin/settings/admin-workflows';
import { AdminHolidays } from '@/screens/admin/settings/admin-holidays';
import { AdminUnassignedApprovals } from '@/screens/admin/settings/admin-unassigned-approvals';
import { AdminOrgSettings } from '@/screens/admin/settings/admin-org-settings';
import { AdminNotifications } from '@/screens/admin/settings/admin-notifications';
import { AdminEmailFilter } from '@/screens/admin/settings/admin-email-filter';
import { AdminLlmConfig } from '@/screens/admin/settings/admin-llm-config';

export const adminJobGradesRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/job-grades',
  component: AdminJobGrades,
});

export const adminCostCentersRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/cost-centers',
  component: AdminCostCenters,
});

export const adminClaimCategoriesRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/claim-categories',
  component: AdminClaimCategories,
});

export const adminPerDiemRatesRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/per-diem-rates',
  component: AdminPerDiemRates,
});

export const adminExchangeRatesRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/exchange-rates',
  component: AdminExchangeRates,
});

export const adminLeavePolicyRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/leave-policy',
  component: AdminLeavePolicy,
});

export const adminWorkflowsRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/workflows',
  component: AdminWorkflows,
});

export const adminUnassignedApprovalsRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/unassigned-approvals',
  component: AdminUnassignedApprovals,
});

export const adminHolidaysRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/holidays',
  component: AdminHolidays,
});

export const adminOrgSettingsRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/org-settings',
  component: AdminOrgSettings,
});

export const adminNotificationsRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/notifications',
  component: AdminNotifications,
});

export const adminEmailFilterRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/email-filter',
  component: AdminEmailFilter,
});

export const adminLlmConfigRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/llm-config',
  component: AdminLlmConfig,
});
