/**
 * Feature catalog — curated, route-key indexed reference for the in-app LLM
 * guide. Each entry describes one user-facing feature: what it is, when to use
 * it, the steps to drive it, and the gotchas a new user typically trips on.
 *
 * The keys MUST be a subset of `CATALOG_KEYS` in
 * `apps/api/src/permissions/permissions.service.ts`. A coherence test enforces
 * this — adding a new route there means adding its guide entry here too (or
 * intentionally leaving it out, in which case the model just won't talk about
 * it).
 *
 * Keep entries short. The model fills in conversational tone; the catalog is
 * the source of truth for *what features exist and who can use them*.
 */

export interface FeatureEntry {
  /** Short human label shown in headings. */
  title: string;
  /** One-line summary of the feature's purpose. */
  summary: string;
  /** Concrete usage steps the LLM can walk the user through. */
  howTo: string[];
  /** Common mistakes / edge cases. Optional. */
  gotchas?: string[];
}

export type FeatureCatalog = Readonly<Record<string, FeatureEntry>>;

export const FEATURE_CATALOG: FeatureCatalog = {
  home: {
    title: 'Home',
    summary: 'Personal dashboard — quick links to the things you use most.',
    howTo: [
      'Open the Home tab in the sidebar.',
      'Use the shortcut tiles to jump to leave, reimbursement, travel, or payslip.',
    ],
  },

  profile: {
    title: 'Profile',
    summary: 'View and edit your personal information, contact details, and bank info.',
    howTo: [
      'Open Profile from the user menu (top-right) or the sidebar.',
      'Edit fields inline, then click Save at the bottom of each section.',
    ],
    gotchas: ['Bank account changes may require HR approval depending on company policy.'],
  },

  'profile.changePassword': {
    title: 'Change password',
    summary: 'Rotate your account password.',
    howTo: [
      'Open Profile → Change password.',
      'Enter your current password, then a new password twice.',
      'You will be signed out and must log in again with the new password.',
    ],
  },

  account: {
    title: 'Account Settings',
    summary: 'Manage your password and two-factor authentication (2FA).',
    howTo: [
      'Open Account Settings from the sidebar.',
      'Change your password under the Password section.',
      'Enable 2FA by clicking "Set up authenticator", scanning the QR code, and confirming the 6-digit code.',
      'Recovery codes are shown once on setup — save them in a safe place.',
    ],
    gotchas: [
      'Disabling 2FA requires your current password to confirm intent.',
      'Recovery codes are single-use and cannot be retrieved after setup.',
    ],
  },

  feedback: {
    title: 'Submit feedback',
    summary: 'Report a bug or share an idea with the HR-portal team.',
    howTo: [
      'Click Feedback in the sidebar.',
      'Pick a category, write your message, optionally attach a screenshot, submit.',
    ],
  },

  reimbursement: {
    title: 'Reimbursement claims',
    summary: 'Submit and track expense claims for company reimbursement.',
    howTo: [
      'Open Reimbursement in the sidebar to see your claim history and statuses.',
      'Click "New reimbursement" to start a claim.',
    ],
  },

  'reimbursement.new': {
    title: 'New reimbursement',
    summary: 'Create a new expense claim with one or more receipts.',
    howTo: [
      'Pick a claim category (meals, transport, etc.).',
      'Upload each receipt — the scanner auto-fills amount, date, and merchant when possible.',
      'Confirm the currency and total, add a brief note, then Submit.',
      'Track approval status on the Reimbursement list page.',
    ],
    gotchas: [
      'Submitting in a foreign currency: the per-claim total still uses the selected currency — exchange to local currency happens at payout.',
      'Receipts older than the company policy window will be auto-flagged for HR review.',
    ],
  },

  leave: {
    title: 'Leave',
    summary: 'View leave balances and the history of your leave requests.',
    howTo: [
      'Open Leave in the sidebar.',
      'Top cards show your current balance per leave type.',
      'Click any past request to see its full approval trail.',
    ],
  },

  'leave.new': {
    title: 'New leave request',
    summary: 'Request paid/unpaid leave covering one or more days.',
    howTo: [
      'Pick the leave type (annual, sick, etc.).',
      'Choose start and end dates — a partial day option is available for half-day leave.',
      'Attach supporting documents before submitting if HR policy requires evidence.',
      'Add a reason, then Submit. Your manager is notified automatically.',
    ],
    gotchas: [
      'Requests overlapping with public holidays auto-skip those days from your balance.',
      'Backdated requests beyond the company window need HR-level approval.',
    ],
  },

  travel: {
    title: 'Business travel',
    summary: 'View and manage your business travel requests.',
    howTo: ['Open Business travel in the sidebar to see ongoing and past trips.'],
  },

  'travel.new': {
    title: 'New travel request',
    summary: 'Plan a business trip with destinations, dates, and estimated per-diem.',
    howTo: [
      'Click "New travel request".',
      'Add one or more legs (city, arrive/depart dates, transport mode).',
      "Per-diem is auto-calculated from each destination's rate table.",
      'Add a purpose statement, then Submit for approval.',
      'After an approved trip ends, add receipt-backed expense lines from the travel detail page.',
    ],
    gotchas: ['You cannot submit overlapping legs — fix the dates first.'],
  },

  payslip: {
    title: 'Payslip',
    summary: 'Download your monthly payslips.',
    howTo: ['Open Payslip in the sidebar.', 'Pick the period you want, then download the PDF.'],
  },

  approvals: {
    title: 'Approvals queue',
    summary:
      'Review and approve or reject leave, reimbursement, and travel requests assigned to you.',
    howTo: [
      'Open Approvals in the sidebar.',
      'Each row shows the requester, type, amount/duration, and pending action.',
      'Open a request to see the full details, then Approve or Reject with a comment.',
    ],
    gotchas: [
      'Once approved, you cannot rescind — ask the requester to withdraw and resubmit if needed.',
    ],
  },

  team: {
    title: 'Team',
    summary: 'See your direct reports and their current leave/travel status.',
    howTo: ['Open Team in the sidebar to view your direct reports as a list.'],
  },

  'interviewer.myInterviews': {
    title: 'My interviews',
    summary: 'Your scheduled interview rounds as an interviewer.',
    howTo: [
      'Open "My interviews" in the sidebar.',
      'Click an upcoming interview to see the candidate CV summary and any prior feedback.',
      'After the interview, open it again and click "Add feedback".',
    ],
  },

  'admin.invite': {
    title: 'Invite employee',
    summary: 'Send an invite email so a new hire can set up their account.',
    howTo: [
      'Open Admin → Invite.',
      "Enter the new hire's email, role, and optional extra roles, then Send invite.",
      'They will receive a link to set their password and complete onboarding.',
    ],
  },

  'admin.employees': {
    title: 'Employee directory',
    summary: 'Browse, search, and edit employee records.',
    howTo: [
      'Open Admin → Employees.',
      'Use search and filters to find an employee.',
      'Click a row to view/edit their profile, role, and additional roles.',
    ],
  },

  'admin.employees.import': {
    title: 'Bulk employee import',
    summary: 'Onboard many employees at once via CSV.',
    howTo: [
      'Open Admin → Employees → Import.',
      'Download the template, fill it in, upload it.',
      'Review the parsed preview — fix any flagged rows — then confirm the import.',
    ],
    gotchas: [
      'Duplicate emails will be skipped, not overwritten.',
      'Role values must match the canonical set: employee, manager, hr, director, system_admin, finance, interviewer.',
    ],
  },

  'admin.workflows': {
    title: 'Approval workflows',
    summary:
      'Configure approval routing for leave, reimbursement, and travel — per country and per condition.',
    howTo: [
      'Open Admin → Workflows.',
      'Pick the workflow type (leave / reimbursement / travel).',
      'Edit conditions and approver steps. Country code matches first.',
      'Save to publish — changes apply to new requests only.',
    ],
  },

  'admin.leavePolicy': {
    title: 'Leave policy',
    summary: 'Define leave types, annual entitlements, accrual rules.',
    howTo: [
      'Open Admin → Leave policy.',
      'Edit existing types or add a new one. Set per-grade entitlements where needed.',
    ],
  },

  'admin.reports': {
    title: 'Reports',
    summary: 'Run reimbursement, business-travel, and leave-balance reports.',
    howTo: [
      'Open Admin → Reports.',
      'Pick a report type and a time range.',
      'Filter by department / cost center / employee, then export to CSV or XLSX.',
    ],
  },

  'admin.permissions': {
    title: 'Permissions',
    summary: 'Edit per-role route access — who can see which screens and actions.',
    howTo: [
      'Open Admin → Permissions.',
      'Pick a role and toggle route keys. Changes audit-log automatically.',
    ],
    gotchas: [
      'Removing a route from system_admin is blocked — system_admin always sees everything.',
    ],
  },

  'admin.orgSettings': {
    title: 'Organization branding',
    summary: 'Upload your company logo and configure branding shown on the login page and sidebar.',
    howTo: [
      'Open Admin → Organization branding (system_admin only).',
      'Upload a logo (PNG, JPEG, WebP, or SVG — max 2 MB).',
      'The logo appears on the login screen and in the sidebar for all users.',
      'Click "Remove logo" to revert to the default text-only branding.',
    ],
    gotchas: [
      'SVG files are validated for basic structure but not fully sanitized — prefer raster formats for untrusted sources.',
      'Only one logo is stored at a time — uploading a new one replaces the previous.',
    ],
  },

  // Help section
  'help.employee': {
    title: 'Employee help',
    summary: 'FAQs and guides for employees using the HR portal.',
    howTo: ['Open Help → Employee from the sidebar to browse help articles.'],
  },

  'help.manager': {
    title: 'Manager help',
    summary: 'Guides for managers on approving requests and managing teams.',
    howTo: ['Open Help → Manager from the sidebar to view manager-specific guides.'],
  },

  'help.admin': {
    title: 'Admin help',
    summary: 'Documentation for HR administrators on configuring the system.',
    howTo: ['Open Help → Admin from the sidebar for admin setup guides.'],
  },

  // Reimbursement
  'reimbursement.detail': {
    title: 'Reimbursement details',
    summary: 'View the full details and approval history of a reimbursement claim.',
    howTo: [
      'Open Reimbursement from the sidebar.',
      'Click on any claim row to see its details, receipts, and approval timeline.',
    ],
  },

  // Leave
  'leave.audit': {
    title: 'Leave audit log',
    summary: 'View the history of all leave request changes and approvals.',
    howTo: [
      'Open Admin → Leave audit (or Leave → Audit tab).',
      'Filter by employee, date range, or status to find specific entries.',
    ],
  },

  // Admin organization
  'admin.unassignedApprovals': {
    title: 'Unassigned approvals',
    summary: 'View and reassign approval requests that have no active approver.',
    howTo: ['Open Admin → Unassigned approvals.', 'Assign each request to a manager or hr user.'],
  },

  'admin.publicHolidays': {
    title: 'Public holidays',
    summary: 'Configure public holidays per country or region.',
    howTo: ['Open Admin → Public holidays.', 'Add or edit holiday calendars by country code.'],
  },

  'admin.claimCategories': {
    title: 'Claim categories',
    summary: 'Define expense categories for reimbursement claims.',
    howTo: [
      'Open Admin → Claim categories.',
      'Add new categories, set spending limits, and assign GL codes.',
    ],
  },

  'admin.perDiemRates': {
    title: 'Per-diem rates',
    summary: 'Configure daily allowance rates by destination for business travel.',
    howTo: [
      'Open Admin → Per-diem rates.',
      'Add rates by city or country, effective dates, and amounts.',
    ],
  },

  'admin.jobGrades': {
    title: 'Job grades',
    summary: 'Define job grades and their associated salary bands.',
    howTo: [
      'Open Admin → Job grades.',
      'Create grades, assign salary ranges, and map to leave entitlements.',
    ],
  },

  'admin.costCenters': {
    title: 'Cost centers',
    summary: 'Manage departments or cost centers for budgeting and reporting.',
    howTo: ['Open Admin → Cost centers.', 'Add or edit cost center codes and names.'],
  },

  // Payroll admin
  'admin.payroll.countries': {
    title: 'Payroll countries',
    summary: 'Configure payroll settings per country.',
    howTo: [
      'Open Admin → Payroll → Countries.',
      'Set up country-specific tax rules and statutory requirements.',
    ],
  },

  'admin.payroll.constants': {
    title: 'Payroll constants',
    summary: 'Define system-wide payroll constants like deduction rates.',
    howTo: [
      'Open Admin → Payroll → Constants.',
      'Edit default values for taxes, benefits, and deductions.',
    ],
  },

  'admin.payroll.brackets': {
    title: 'Tax brackets',
    summary: 'Configure income tax brackets per country.',
    howTo: [
      'Open Admin → Payroll → Brackets.',
      'Add tax bands with minimum, maximum, and rate percentages.',
    ],
  },

  'admin.payroll.components': {
    title: 'Payroll components',
    summary: 'Define salary components like basic, hra, transport, etc.',
    howTo: [
      'Open Admin → Payroll → Components.',
      'Create components with type (earning/deduction) and calculation rules.',
    ],
  },

  'admin.payroll.profiles': {
    title: 'Payroll profiles',
    summary: 'Assign payroll component packages to employee groups.',
    howTo: [
      'Open Admin → Payroll → Profiles.',
      'Create profiles with selected components and assign to employees.',
    ],
  },

  'admin.payroll.runs': {
    title: 'Payroll runs',
    summary: 'Run payroll for a given period and generate payslips.',
    howTo: [
      'Open Admin → Payroll → Runs.',
      'Select period, run pre-calculation, review, then finalize.',
    ],
  },

  'admin.payroll.runDetail': {
    title: 'Payroll run details',
    summary: 'View a specific payroll run and individual employee breakdowns.',
    howTo: [
      'Open Admin → Payroll → Runs.',
      'Click on a run to see per-employee earnings and deductions.',
    ],
  },

  'admin.payroll.settings': {
    title: 'Payroll settings',
    summary: 'Global payroll configuration like pay frequency and currency.',
    howTo: [
      'Open Admin → Payroll → Settings.',
      'Configure pay schedule, default currency, and approval workflows.',
    ],
  },

  'admin.payroll.exports': {
    title: 'Payroll exports',
    summary: 'Download bank-transfer and accounting-journal files for a finalized run.',
    howTo: [
      'Open Admin → Payroll → Runs and select a finalized run.',
      'Choose Export, then download the bank-transfer or journal file.',
    ],
  },

  // Recruitment admin
  'admin.jobOpenings': {
    title: 'Job openings',
    summary: 'Create and manage job requisitions.',
    howTo: [
      'Open Admin → Job openings.',
      'Create a new opening, set requirements, and publish to the career site.',
    ],
  },

  'admin.candidates': {
    title: 'Candidate list',
    summary: 'View all applicants across open positions.',
    howTo: [
      'Open Admin → Candidates.',
      'Search, filter by status, and click to view individual profiles.',
    ],
  },

  'admin.candidateDetail': {
    title: 'Candidate profile',
    summary: 'View full candidate details, resume, and application history.',
    howTo: [
      'Open Admin → Candidates and click on a candidate row.',
      'View resume, interview scores, and status timeline.',
    ],
  },

  'admin.interviews': {
    title: 'Scheduled interviews',
    summary: 'View and manage all scheduled interview rounds.',
    howTo: [
      'Open Admin → Interviews.',
      'See upcoming interviews, reschedule, or cancel as needed.',
    ],
  },

  'admin.interviewFeedback': {
    title: 'Interview feedback',
    summary: 'Review feedback submitted by interviewers.',
    howTo: [
      'Open Admin → Interview feedback.',
      'Read feedback for each candidate round and make hiring decisions.',
    ],
  },

  'admin.pipeline': {
    title: 'Recruitment pipeline',
    summary: 'Visual pipeline of candidates through hiring stages.',
    howTo: ['Open Admin → Pipeline.', 'Drag candidates between stages or view the kanban board.'],
  },

  'admin.roundTemplates': {
    title: 'Interview round templates',
    summary: 'Define standard interview round structures.',
    howTo: [
      'Open Admin → Round templates.',
      'Create templates with stages, interviewers, and evaluation criteria.',
    ],
  },

  'admin.offers': {
    title: 'Job offers',
    summary: 'Create, send, and track job offers.',
    howTo: ['Open Admin → Offers.', 'Draft an offer, send to candidate, and track acceptance.'],
  },

  // Recruitment candidate actions
  'recruitment.candidate.moveToInterviewing': {
    title: 'Move to interviewing',
    summary: 'Advance a candidate to the interview stage.',
    howTo: [
      'Open Admin → Candidates, select a candidate.',
      'Click "Move to interviewing" to schedule the next round.',
    ],
  },

  'recruitment.candidate.scheduleRound': {
    title: 'Schedule interview round',
    summary: 'Book an interview slot for a candidate.',
    howTo: [
      'Open Admin → Interviews, click "Schedule".',
      'Pick candidate, round type, date/time, and interviewers.',
    ],
  },

  'recruitment.candidate.sendOffer': {
    title: 'Send job offer',
    summary: 'Send an offer letter to a candidate.',
    howTo: [
      'Open Admin → Offers, click "New offer".',
      'Fill salary, start date, benefits, and send to candidate.',
    ],
  },

  'recruitment.candidate.acceptOffer': {
    title: 'Accept offer',
    summary: 'Mark a candidate as having accepted their offer.',
    howTo: [
      'Open Admin → Offers, click on an offer.',
      'Click "Accept" to update candidate status.',
    ],
  },

  'recruitment.candidate.declineOffer': {
    title: 'Decline offer',
    summary: 'Mark a candidate as having declined the offer.',
    howTo: [
      'Open Admin → Offers, click on an offer.',
      'Click "Decline" and optionally add a reason.',
    ],
  },

  'recruitment.candidate.reject': {
    title: 'Reject candidate',
    summary: 'Reject a candidate from the hiring process.',
    howTo: ['Open Admin → Candidates, select a candidate.', 'Click "Reject" and provide a reason.'],
  },

  'recruitment.candidate.withdraw': {
    title: 'Withdraw candidate',
    summary: 'Withdraw a candidate application at their request.',
    howTo: [
      'Open Admin → Candidates, select a candidate.',
      'Click "Withdraw" to mark them as withdrawn.',
    ],
  },

  'recruitment.candidate.createEmployeeDraft': {
    title: 'Create employee draft',
    summary: 'Create a pre-onboarding employee record from a candidate.',
    howTo: [
      'Open Admin → Candidates, select an accepted candidate.',
      'Click "Create employee draft" to start onboarding.',
    ],
  },

  // Recruitment employee actions
  'recruitment.employee.captureEmployment': {
    title: 'Capture employment details',
    summary: 'Enter employment contract details for a new hire.',
    howTo: [
      'Open Recruitment → Employee draft.',
      'Fill job title, department, start date, and contract type.',
    ],
  },

  'recruitment.employee.capturePayroll': {
    title: 'Capture payroll details',
    summary: 'Set up payroll information for a new hire.',
    howTo: [
      'Open Recruitment → Employee draft → Payroll tab.',
      'Enter salary components, bank details, and tax info.',
    ],
  },

  'recruitment.employee.activate': {
    title: 'Activate employee',
    summary: 'Complete onboarding and activate the employee in the system.',
    howTo: [
      'Open Recruitment → Employee draft.',
      'Review all details and click "Activate" to finalize.',
    ],
  },

  // Admin audit
  'admin.audit.salary': {
    title: 'Salary audit log',
    summary: 'View history of all salary changes and adjustments.',
    howTo: [
      'Open Admin → Audit → Salary.',
      'Filter by employee or date range to see salary change history.',
    ],
  },

  'admin.audit.leave': {
    title: 'Leave audit log',
    summary: 'Track all leave balance adjustments and overrides.',
    howTo: [
      'Open Admin → Audit → Leave.',
      'View leave balance changes, approvals, and manual adjustments.',
    ],
  },

  'admin.audit.outbound': {
    title: 'Outbound audit',
    summary: 'Track data exports and outbound integrations.',
    howTo: ['Open Admin → Audit → Outbound.', 'View who exported what data and when.'],
  },

  'admin.reimbursement-report': {
    title: 'Reimbursement report',
    summary: 'Review reimbursement claims, totals, and exportable report data.',
    howTo: [
      'Open Admin → Reports → Reimbursement report.',
      'Filter by date, employee, status, category, or cost center before exporting.',
    ],
  },

  'admin.travel-report': {
    title: 'Travel report',
    summary: 'Review travel requests, distance totals, and exportable report data.',
    howTo: [
      'Open Admin → Reports → Travel report.',
      'Filter by date, employee, status, destination, or cost center before exporting.',
    ],
  },

  // Admin feedback & plans
  'admin.feedback': {
    title: 'Feedback management',
    summary: 'Review and respond to user-submitted feedback.',
    howTo: [
      'Open Admin → Feedback.',
      'Read feedback entries, assign to teams, and mark as resolved.',
    ],
  },

  'admin.upgradePlans': {
    title: 'Upgrade plans',
    summary: 'View and manage subscription plans.',
    howTo: [
      'Open Admin → Upgrade plans.',
      'Compare features across plans and change subscription.',
    ],
  },

  'admin.upgradePlanDetail': {
    title: 'Plan details',
    summary: 'View detailed information about a specific plan.',
    howTo: [
      'Open Admin → Upgrade plans, click on a plan.',
      'See included features, pricing, and upgrade options.',
    ],
  },

  'admin.calendarSync': {
    title: 'Calendar sync',
    summary: 'Configure calendar integration for leave and interviews.',
    howTo: [
      'Open Admin → Calendar sync.',
      'Connect Google/Outlook calendar and set sync preferences.',
    ],
  },

  'admin.notifications': {
    title: 'Notification center',
    summary: 'Enable or disable each automated email notification system-wide.',
    howTo: [
      'Open Admin → Notification center.',
      'Toggle individual notifications on or off using the row switches.',
      'Use "Disable all" to suppress all outgoing emails at once (e.g. during maintenance).',
      'Use "Enable all" to restore all notifications.',
    ],
    gotchas: [
      'Disabling a notification suppresses it silently — no bounce or error is returned to senders.',
      'Changes are audit-logged per ISO 27001 A.12.4.1.',
    ],
  },

  'admin.emailFilter': {
    title: 'Email filter',
    summary:
      'Manage a global allow/deny list that gates every outbound email by address or domain.',
    howTo: [
      'Open Admin → Email filter.',
      'Add a whitelist entry to restrict outbound email to only those addresses or domains.',
      'Add a blacklist entry to permanently block a specific address or domain.',
      'Delete an entry to remove the restriction.',
    ],
    gotchas: [
      'Blacklist always wins — a blacklisted address is suppressed even if it is also whitelisted.',
      'If the whitelist is non-empty, only whitelisted addresses receive email.',
      'Blocked sends return ok silently so queues do not retry; check audit logs to confirm suppression.',
      'Changes are audit-logged per ISO 27001 A.12.4.1.',
    ],
  },
};
