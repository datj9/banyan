import { createRoute } from '@tanstack/react-router';
import { adminLayoutRoute } from '../router';
import { AdminSalaryAudit } from '@/screens/admin/audit/admin-audit';
import { AdminOutboundAudit } from '@/screens/admin/audit/admin-outbound-audit';

export const adminSalaryAuditRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/audit/salary',
  component: AdminSalaryAudit,
});

export const adminOutboundAuditRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/audit/outbound',
  component: AdminOutboundAudit,
});
