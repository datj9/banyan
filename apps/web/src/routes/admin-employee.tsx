import { createRoute } from '@tanstack/react-router';
import { adminLayoutRoute } from '../router';
import { AdminEmployees } from '@/screens/admin/employees/admin-employees';
import { AdminEmployeesImport } from '@/screens/admin-employees-import';

export const adminEmployeesRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/employees',
  component: AdminEmployees,
});

export const adminEmployeesImportRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/employees/import',
  component: AdminEmployeesImport,
});
