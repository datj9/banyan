import { createRoute } from '@tanstack/react-router';
import { adminLayoutRoute } from '../router';
import { AdminPayrollCountries } from '@/screens/admin/payroll/admin-payroll-countries';
import { AdminPayrollConstants } from '@/screens/admin/payroll/admin-payroll-constants';
import { AdminPayrollBrackets } from '@/screens/admin/payroll/admin-payroll-brackets';
import { AdminPayrollComponents } from '@/screens/admin/payroll/admin-payroll-components';
import { AdminPayrollProfiles } from '@/screens/admin/payroll/admin-payroll-profiles';
import { AdminPayrollRuns } from '@/screens/admin/payroll/admin-payroll-runs';
import { AdminPayrollRunDetail } from '@/screens/admin/payroll/admin-payroll-run-detail';
import { AdminPayrollSettings } from '@/screens/admin/payroll/admin-payroll-settings';

export const adminPayrollCountriesRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/payroll/countries',
  component: AdminPayrollCountries,
});

export const adminPayrollConstantsRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/payroll/constants',
  component: AdminPayrollConstants,
});

export const adminPayrollBracketsRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/payroll/brackets',
  component: AdminPayrollBrackets,
});

export const adminPayrollComponentsRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/payroll/components',
  component: AdminPayrollComponents,
});

export const adminPayrollProfilesRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/payroll/profiles',
  component: AdminPayrollProfiles,
});

export const adminPayrollRunsRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/payroll/runs',
  component: AdminPayrollRuns,
});

export const adminPayrollRunDetailRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/payroll/runs/$id',
  component: AdminPayrollRunDetail,
});

export const adminPayrollSettingsRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/payroll/settings',
  component: AdminPayrollSettings,
});
