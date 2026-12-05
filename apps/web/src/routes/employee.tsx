import { createRoute } from '@tanstack/react-router';
import { appLayoutRoute } from '../router';
import { Payslip } from '@/screens/employee/payslip';
import { Team } from '@/screens/employee/team';
import { ApprovalInbox } from '@/screens/employee/approvals';
import { Profile } from '@/screens/employee/profile';
import { ChangePassword } from '@/screens/employee/change-password';
import { AccountSettings } from '@/screens/employee/account-settings';
import { FeedbackScreen } from '@/screens/employee/feedback';
import { MyCalendarSyncStatus } from '@/screens/employee/my-calendar-sync-status';

export const payslipRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/payslip',
  component: Payslip,
});

export const teamRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/team',
  component: Team,
});

export const approvalsRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/approvals',
  component: ApprovalInbox,
});

export const profileRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/profile',
  component: Profile,
});

export const changePasswordRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/profile/change-password',
  component: ChangePassword,
});

export const accountRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/account',
  component: AccountSettings,
});

export const feedbackRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/feedback',
  component: FeedbackScreen,
});

export const myCalendarSyncRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/calendar-sync',
  component: MyCalendarSyncStatus,
});
