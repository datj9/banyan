import { createRoute } from '@tanstack/react-router';
import { adminLayoutRoute } from '../router';
import { AdminLeaveAudit } from '@/screens/admin/audit/admin-leave-audit';

export const adminLeaveAuditRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/audit/leave',
  component: AdminLeaveAudit,
});
