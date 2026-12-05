/**
 * Static notification catalog (HR-43 WS6).
 *
 * Every emailed notification the system can send is listed here.
 * The enabled/disabled state for each key lives in the `notification_settings`
 * DB table (default = enabled when no row exists).
 *
 * Keys MUST be kept in sync with:
 *   - NotificationGateService.isEnabled / setEnabled callers
 *   - permissions/route-catalog.ts CATALOG_KEYS + HR_ROUTES (admin.notifications)
 *   - any migration that seeds default rows
 */

export type NotificationChannel = 'email';
export type NotificationCategory = 'payroll' | 'finance' | 'approvals' | 'recruitment';

export interface NotificationEntry {
  /** Stable machine key used in DB + gate checks. */
  key: string;
  /** Human-readable display name for the admin UI. */
  name: string;
  /** One-sentence description of when this notification fires. */
  description: string;
  /** Human-readable trigger condition shown in the admin UI. */
  trigger: string;
  category: NotificationCategory;
  channel: NotificationChannel;
}

/**
 * Exactly 6 email-channel notifications (HR-43 WS6 amended catalog).
 * calendar_sync excluded (no email). candidate_withdraw excluded (no email).
 */
export const NOTIFICATION_CATALOG: readonly NotificationEntry[] = [
  {
    key: 'payslip_password',
    name: 'Payslip password delivery',
    description: 'Sends the PDF password to the employee after a pay run is released.',
    trigger: 'Pay run released',
    category: 'payroll',
    channel: 'email',
  },
  {
    key: 'finance_digest',
    name: 'Finance weekly digest',
    description: 'Sends a weekly payroll summary to all HR users.',
    trigger: 'Scheduled weekly (cron)',
    category: 'finance',
    channel: 'email',
  },
  {
    key: 'overdue_escalation',
    name: 'Overdue approval escalation',
    description: 'Notifies approvers when reimbursement claims are pending more than 3 days.',
    trigger: 'Scheduled daily (cron)',
    category: 'approvals',
    channel: 'email',
  },
  {
    key: 'approver_digest',
    name: 'Approver pending digest',
    description: 'Sends a summary of pending approvals to each approver.',
    trigger: 'Scheduled weekly (cron)',
    category: 'approvals',
    channel: 'email',
  },
  {
    key: 'offer_delivery',
    name: 'Offer letter delivery',
    description: 'Emails the signed offer letter PDF to the candidate.',
    trigger: 'HR clicks Send Offer',
    category: 'recruitment',
    channel: 'email',
  },
  {
    key: 'candidate_reject',
    name: 'Candidate rejection letter',
    description: 'Emails the rejection letter PDF to the candidate.',
    trigger: 'HR clicks Reject candidate',
    category: 'recruitment',
    channel: 'email',
  },
] as const;

/** Set of all valid notification keys for O(1) lookup. */
export const NOTIFICATION_KEYS = new Set<string>(NOTIFICATION_CATALOG.map((e) => e.key));
