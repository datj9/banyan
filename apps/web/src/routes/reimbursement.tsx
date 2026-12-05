import { createRoute } from '@tanstack/react-router';
import { appLayoutRoute } from '../router';
import { ReimbList, ReimbNew, ReimbDetail } from '@/screens/reimbursement/reimbursement';

export const reimbListRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/reimbursement',
  component: ReimbList,
});

export const reimbNewRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/reimbursement/new',
  component: ReimbNew,
});

export const reimbDetailRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/reimbursement/$id',
  component: ReimbDetail,
});
