import { createRoute } from '@tanstack/react-router';
import { appLayoutRoute } from '../router';
import { LeaveHome, LeaveNew, LeaveDetail } from '@/screens/leave/leave';
import { LeaveAudit } from '@/screens/leave/leave-audit';

export const leaveRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/leave',
  component: LeaveHome,
});

export const leaveNewRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/leave/new',
  component: LeaveNew,
});

export const leaveAuditRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/leave/audit',
  component: LeaveAudit,
});

export const leaveDetailRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/leave/$id',
  component: LeaveDetail,
});
