import { createRoute } from '@tanstack/react-router';
import { appLayoutRoute } from '../router';
import { HelpEmployee } from '@/screens/employee/help-employee';
import { HelpManager } from '@/screens/employee/help-manager';
import { HelpAdmin } from '@/screens/employee/help-admin';
import { InterviewerMyInterviews } from '@/screens/employee/interviewer-my-interviews';

export const helpEmployeeRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/help/employee',
  component: HelpEmployee,
});

export const helpManagerRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/help/manager',
  component: HelpManager,
});

export const helpAdminRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/help/admin',
  component: HelpAdmin,
});

export const interviewerMyInterviewsRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/interviewer/my-interviews',
  component: InterviewerMyInterviews,
});
