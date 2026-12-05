export type RouteGroup =
  | 'general'
  | 'self-service'
  | 'approvals'
  | 'admin-org'
  | 'admin-payroll'
  | 'admin-recruitment'
  | 'admin-recruitment-actions'
  | 'admin-reports'
  | 'admin-system'
  | 'interviewer';

export interface RouteEntry {
  key: string;
  path: string;
  group: RouteGroup;
  label: string;
}

export const ROUTE_CATALOG: readonly RouteEntry[] = [
  // general
  { key: 'home', path: '/home', group: 'general', label: 'Home' },
  { key: 'profile', path: '/profile', group: 'general', label: 'Profile' },
  {
    key: 'profile.changePassword',
    path: '/profile/change-password',
    group: 'general',
    label: 'Change Password',
  },
  { key: 'account', path: '/account', group: 'general', label: 'Account Settings' },
  { key: 'feedback', path: '/feedback', group: 'general', label: 'Feedback' },
  { key: 'help.employee', path: '/help/employee', group: 'general', label: 'Help (Employee)' },
  { key: 'help.manager', path: '/help/manager', group: 'general', label: 'Help (Manager)' },
  { key: 'help.admin', path: '/help/admin', group: 'general', label: 'Help (Admin)' },
  // self-service
  { key: 'reimbursement', path: '/reimbursement', group: 'self-service', label: 'Reimbursement' },
  {
    key: 'reimbursement.new',
    path: '/reimbursement/new',
    group: 'self-service',
    label: 'New Reimbursement',
  },
  {
    key: 'reimbursement.detail',
    path: '/reimbursement/:id',
    group: 'self-service',
    label: 'Reimbursement Detail',
  },
  { key: 'leave', path: '/leave', group: 'self-service', label: 'Leave' },
  { key: 'leave.new', path: '/leave/new', group: 'self-service', label: 'New Leave' },
  { key: 'leave.audit', path: '/leave/audit', group: 'self-service', label: 'Leave Audit' },
  { key: 'travel', path: '/travel', group: 'self-service', label: 'Business Travel' },
  { key: 'travel.new', path: '/travel/new', group: 'self-service', label: 'New Travel Request' },
  { key: 'payslip', path: '/payslip', group: 'self-service', label: 'Payslip' },
  // approvals
  { key: 'approvals', path: '/approvals', group: 'approvals', label: 'Approvals' },
  { key: 'team', path: '/team', group: 'approvals', label: 'Team' },
  // admin-org
  { key: 'admin.invite', path: '/admin/invite', group: 'admin-org', label: 'Invite Employee' },
  {
    key: 'admin.employees',
    path: '/admin/employees',
    group: 'admin-org',
    label: 'Employee Directory',
  },
  {
    key: 'admin.employees.import',
    path: '/admin/employees/import',
    group: 'admin-org',
    label: 'Import Employees',
  },
  { key: 'admin.jobGrades', path: '/admin/job-grades', group: 'admin-org', label: 'Job Grades' },
  {
    key: 'admin.costCenters',
    path: '/admin/cost-centers',
    group: 'admin-org',
    label: 'Cost Centers',
  },
  {
    key: 'admin.claimCategories',
    path: '/admin/claim-categories',
    group: 'admin-org',
    label: 'Claim Categories',
  },
  {
    key: 'admin.perDiemRates',
    path: '/admin/per-diem-rates',
    group: 'admin-org',
    label: 'Per Diem Rates',
  },
  {
    key: 'admin.leavePolicy',
    path: '/admin/leave-policy',
    group: 'admin-org',
    label: 'Leave Policy',
  },
  { key: 'admin.workflows', path: '/admin/workflows', group: 'admin-org', label: 'Workflows' },
  {
    key: 'admin.unassignedApprovals',
    path: '/admin/unassigned-approvals',
    group: 'admin-org',
    label: 'Unassigned Approvals',
  },
  {
    key: 'admin.publicHolidays',
    path: '/admin/holidays',
    group: 'admin-org',
    label: 'Public Holidays',
  },
  // admin-payroll
  {
    key: 'admin.payroll.countries',
    path: '/admin/payroll/countries',
    group: 'admin-payroll',
    label: 'Payroll Countries',
  },
  {
    key: 'admin.payroll.constants',
    path: '/admin/payroll/constants',
    group: 'admin-payroll',
    label: 'Payroll Constants',
  },
  {
    key: 'admin.payroll.brackets',
    path: '/admin/payroll/brackets',
    group: 'admin-payroll',
    label: 'Tax Brackets',
  },
  {
    key: 'admin.payroll.components',
    path: '/admin/payroll/components',
    group: 'admin-payroll',
    label: 'Payroll Components',
  },
  {
    key: 'admin.payroll.profiles',
    path: '/admin/payroll/profiles',
    group: 'admin-payroll',
    label: 'Payroll Profiles',
  },
  {
    key: 'admin.payroll.runs',
    path: '/admin/payroll/runs',
    group: 'admin-payroll',
    label: 'Payroll Runs',
  },
  {
    key: 'admin.payroll.runDetail',
    path: '/admin/payroll/runs/:id',
    group: 'admin-payroll',
    label: 'Payroll Run Detail',
  },
  {
    key: 'admin.payroll.exports',
    path: '/admin/payroll/runs/:id/exports',
    group: 'admin-payroll',
    label: 'Payroll Exports',
  },
  {
    key: 'admin.payroll.settings',
    path: '/admin/payroll/settings',
    group: 'admin-payroll',
    label: 'Payroll Settings',
  },
  // admin-recruitment
  {
    key: 'admin.jobOpenings',
    path: '/admin/job-openings',
    group: 'admin-recruitment',
    label: 'Job Openings',
  },
  {
    key: 'admin.candidates',
    path: '/admin/candidates',
    group: 'admin-recruitment',
    label: 'Candidates',
  },
  {
    key: 'admin.candidateDetail',
    path: '/admin/candidates/:id',
    group: 'admin-recruitment',
    label: 'Candidate Detail',
  },
  {
    key: 'admin.interviews',
    path: '/admin/interviews',
    group: 'admin-recruitment',
    label: 'Interviews',
  },
  {
    key: 'admin.interviewFeedback',
    path: '/admin/interviews/:id/feedback',
    group: 'admin-recruitment',
    label: 'Interview Feedback',
  },
  {
    key: 'interviewer.myInterviews',
    path: '/interviewer/my-interviews',
    group: 'interviewer',
    label: 'My Interviews',
  },
  { key: 'admin.pipeline', path: '/admin/pipeline', group: 'admin-recruitment', label: 'Pipeline' },
  {
    key: 'admin.roundTemplates',
    path: '/admin/round-templates',
    group: 'admin-recruitment',
    label: 'Round Templates',
  },
  {
    key: 'admin.offers',
    path: '/admin/candidates/:id/offer',
    group: 'admin-recruitment',
    label: 'Offers',
  },
  {
    key: 'recruitment.candidate.moveToInterviewing',
    path: 'POST /admin/candidates/:id/move-to-interviewing',
    group: 'admin-recruitment-actions',
    label: 'Move Candidate to Interviewing',
  },
  {
    key: 'recruitment.candidate.scheduleRound',
    path: 'POST /admin/candidates/:id/rounds',
    group: 'admin-recruitment-actions',
    label: 'Schedule Interview Round',
  },
  {
    key: 'recruitment.candidate.sendOffer',
    path: 'POST /admin/candidates/:id/offer',
    group: 'admin-recruitment-actions',
    label: 'Send Offer Letter',
  },
  {
    key: 'recruitment.candidate.acceptOffer',
    path: 'POST /admin/candidates/:id/offer/accept',
    group: 'admin-recruitment-actions',
    label: 'Record Offer Acceptance',
  },
  {
    key: 'recruitment.candidate.declineOffer',
    path: 'POST /admin/candidates/:id/offer/decline',
    group: 'admin-recruitment-actions',
    label: 'Record Offer Decline',
  },
  {
    key: 'recruitment.candidate.reject',
    path: 'POST /admin/candidates/:id/reject',
    group: 'admin-recruitment-actions',
    label: 'Reject Candidate',
  },
  {
    key: 'recruitment.candidate.withdraw',
    path: 'POST /admin/candidates/:id/withdraw',
    group: 'admin-recruitment-actions',
    label: 'Withdraw Candidate',
  },
  {
    key: 'recruitment.candidate.createEmployeeDraft',
    path: 'POST /admin/candidates/:id/become-employee/draft',
    group: 'admin-recruitment-actions',
    label: 'Create Employee Draft',
  },
  {
    key: 'recruitment.employee.captureEmployment',
    path: 'PATCH /admin/employees/:id/employment',
    group: 'admin-recruitment-actions',
    label: 'Capture Employment Details',
  },
  {
    key: 'recruitment.employee.capturePayroll',
    path: 'PATCH /admin/employees/:id/payroll-setup',
    group: 'admin-recruitment-actions',
    label: 'Capture Payroll Setup',
  },
  {
    key: 'recruitment.employee.activate',
    path: 'POST /admin/employees/:id/activate',
    group: 'admin-recruitment-actions',
    label: 'Activate Draft Employee',
  },
  // admin-reports
  { key: 'admin.reports', path: '/admin/reports', group: 'admin-reports', label: 'Reports' },
  {
    key: 'admin.audit.salary',
    path: '/admin/audit/salary',
    group: 'admin-reports',
    label: 'Salary Audit',
  },
  {
    key: 'admin.audit.leave',
    path: '/admin/audit/leave',
    group: 'admin-reports',
    label: 'Leave Audit',
  },
  {
    key: 'admin.audit.outbound',
    path: '/admin/audit/outbound',
    group: 'admin-reports',
    label: 'External Requests Audit',
  },
  {
    key: 'admin.reimbursement-report',
    path: '/admin/reimbursement-report',
    group: 'admin-reports',
    label: 'Reimbursement Report',
  },
  {
    key: 'admin.travel-report',
    path: '/admin/travel-report',
    group: 'admin-reports',
    label: 'Travel Report',
  },
  // admin-system
  { key: 'admin.feedback', path: '/admin/feedback', group: 'admin-system', label: 'Feedback' },
  {
    key: 'admin.upgradePlans',
    path: '/admin/upgrade-plans',
    group: 'admin-system',
    label: 'Upgrade Plans',
  },
  {
    key: 'admin.upgradePlanDetail',
    path: '/admin/upgrade-plans/:id',
    group: 'admin-system',
    label: 'Upgrade Plan Detail',
  },
  {
    key: 'admin.permissions',
    path: '/admin/permissions',
    group: 'admin-system',
    label: 'Permissions',
  },
  {
    key: 'admin.calendarSync',
    path: '/admin/calendar-sync',
    group: 'admin-system',
    label: 'Google Calendar Sync',
  },
  {
    key: 'admin.orgSettings',
    path: '/admin/org-settings',
    group: 'admin-system',
    label: 'Organization Branding',
  },
  {
    key: 'admin.notifications',
    path: '/admin/notifications',
    group: 'admin-system',
    label: 'Notification Center',
  },
  {
    key: 'admin.emailFilter',
    path: '/admin/email-filter',
    group: 'admin-system',
    label: 'Email Filter',
  },
];

export type RouteKey = (typeof ROUTE_CATALOG)[number]['key'];

export const CATALOG_KEY_SET: ReadonlySet<string> = new Set(ROUTE_CATALOG.map((e) => e.key));

import type { AppRole } from './enums';
export type { AppRole };

const GENERAL: RouteKey[] = ['home', 'profile', 'profile.changePassword', 'account', 'feedback'];
const REIMB: RouteKey[] = ['reimbursement', 'reimbursement.new', 'reimbursement.detail'];
const ADMIN_ORG: RouteKey[] = [
  'admin.invite',
  'admin.employees',
  'admin.employees.import',
  'admin.jobGrades',
  'admin.costCenters',
  'admin.claimCategories',
  'admin.perDiemRates',
  'admin.leavePolicy',
  'admin.workflows',
  'admin.unassignedApprovals',
  'admin.publicHolidays',
];
const ADMIN_PAYROLL: RouteKey[] = [
  'admin.payroll.countries',
  'admin.payroll.constants',
  'admin.payroll.brackets',
  'admin.payroll.components',
  'admin.payroll.profiles',
  'admin.payroll.runs',
  'admin.payroll.runDetail',
  'admin.payroll.exports',
  'admin.payroll.settings',
];
const ADMIN_RECRUITMENT: RouteKey[] = [
  'admin.jobOpenings',
  'admin.candidates',
  'admin.candidateDetail',
  'admin.interviews',
  'admin.interviewFeedback',
  'admin.pipeline',
  'admin.roundTemplates',
  'admin.offers',
  'recruitment.candidate.moveToInterviewing',
  'recruitment.candidate.scheduleRound',
  'recruitment.candidate.sendOffer',
  'recruitment.candidate.acceptOffer',
  'recruitment.candidate.declineOffer',
  'recruitment.candidate.reject',
  'recruitment.candidate.withdraw',
  'recruitment.candidate.createEmployeeDraft',
  'recruitment.employee.captureEmployment',
  'recruitment.employee.capturePayroll',
  'recruitment.employee.activate',
];
const ADMIN_REPORTS: RouteKey[] = [
  'admin.reports',
  'admin.audit.salary',
  'admin.audit.leave',
  'admin.audit.outbound',
  'admin.reimbursement-report',
  'admin.travel-report',
];
const ADMIN_SYSTEM_BASE: RouteKey[] = [
  'admin.feedback',
  'admin.upgradePlans',
  'admin.upgradePlanDetail',
];
const HR_ROUTES: RouteKey[] = [
  ...GENERAL,
  'help.admin',
  ...REIMB,
  'approvals',
  ...ADMIN_ORG,
  ...ADMIN_PAYROLL,
  ...ADMIN_RECRUITMENT,
  ...ADMIN_REPORTS,
  ...ADMIN_SYSTEM_BASE,
  'admin.notifications',
  'admin.emailFilter',
];

export const DEFAULT_ROLE_ROUTES: Readonly<Record<AppRole, readonly RouteKey[]>> = {
  employee: [
    ...GENERAL,
    'help.employee',
    ...REIMB,
    'leave',
    'leave.new',
    'leave.audit',
    'travel',
    'travel.new',
    'payslip',
  ],
  manager: [...GENERAL, 'help.manager', ...REIMB, 'approvals', 'team'],
  director: [...GENERAL, 'help.manager', ...REIMB, 'approvals', 'team'],
  finance: [...GENERAL, 'help.employee', ...REIMB, 'approvals'],
  hr: HR_ROUTES,
  system_admin: [...HR_ROUTES, 'admin.permissions', 'admin.calendarSync', 'admin.orgSettings'],
  // Interviewer is an employee with extra panel-membership privileges. They
  // inherit the standard employee routes plus admin.interviewFeedback so the
  // feedback controller's panel-membership check decides which interviews they can act on.
  interviewer: [
    ...GENERAL,
    'help.employee',
    ...REIMB,
    'leave',
    'leave.new',
    'leave.audit',
    'travel',
    'travel.new',
    'payslip',
    'admin.interviewFeedback',
    'interviewer.myInterviews',
  ],
};
