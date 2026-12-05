import {
  pgTable,
  uuid,
  text,
  timestamp,
  boolean,
  integer,
  bigint,
  numeric,
  jsonb,
  date,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { employees, costCenters, users, countries } from './core';

// Roles mirror the prototype's 3 personas plus explicit director/system_admin.
// `interviewer` (added in HR-18 slice 3) carries no extra privileges by itself —
// it lets the eligible-interviewer typeahead pick non-management staff to sit
// on a panel without granting them HR-side write access.

export const leaveAuditLog = pgTable(
  'leave_audit_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    actorId: uuid('actor_id').notNull(),
    actorRole: text('actor_role').notNull(),
    employeeId: uuid('employee_id').notNull(),
    leaveRequestId: uuid('leave_request_id'),
    action: text('action').notNull(), // created | approved | rejected | cancelled | admin_adjusted
    fromStatus: text('from_status'),
    toStatus: text('to_status'),
    leaveType: text('leave_type'),
    days: numeric('days', { precision: 5, scale: 1 }),
    comment: text('comment'),
    ip: text('ip'),
    at: timestamp('at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    employeeAtIdx: index('leave_audit_log_employee_at_idx').on(t.employeeId, t.at),
    actorAtIdx: index('leave_audit_log_actor_at_idx').on(t.actorId, t.at),
    requestIdx: index('leave_audit_log_request_idx').on(t.leaveRequestId, t.at),
  }),
);

export const exchangeRates = pgTable(
  'exchange_rates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    fromCurrency: text('from_currency').notNull(),
    toCurrency: text('to_currency').notNull(),
    rate: numeric('rate', { precision: 18, scale: 8 }).notNull(),
    effectiveDate: date('effective_date').notNull(),
    source: text('source').notNull().default('manual'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    createdBy: uuid('created_by').notNull(),
  },
  (t) => ({
    pairDateUnique: uniqueIndex('exchange_rates_pair_date_unique').on(
      t.fromCurrency,
      t.toCurrency,
      t.effectiveDate,
    ),
    lookupIdx: index('exchange_rates_lookup_idx').on(t.fromCurrency, t.toCurrency, t.effectiveDate),
  }),
);

export const reimbursementClaims = pgTable(
  'reimbursement_claims',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    category: text('category').notNull(),
    // Numeric(14,2) so USD cents survive. Column name kept for back-compat —
    // semantically this is the amount in `currency`, not necessarily IDR.
    // Drizzle returns numeric columns as `string`; callers must `parseFloat`.
    amountIdr: numeric('amount_idr', { precision: 14, scale: 2 }).notNull(),
    currency: text('currency').notNull().default('IDR'),
    description: text('description'),
    costCenterId: uuid('cost_center_id').references(() => costCenters.id),
    status: text('status').notNull().default('pending'),
    submittedAt: timestamp('submitted_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    // OCR-extracted fields. vendor + claimDate are user-editable via the
    // confirmation form; the raw_ocr_* columns preserve the source for audit.
    vendor: text('vendor'),
    claimDate: date('claim_date'),
    rawOcrText: text('raw_ocr_text'),
    ocrConfidence: numeric('ocr_confidence', { precision: 4, scale: 3 }),
    ocrSource: text('ocr_source'), // 'vision' | 'tesseract'
    requiresReview: boolean('requires_review').notNull().default(false),
    // Denormalized YYYY-MM for fast monthly reporting queries.
    month: text('month'),
    // HR-13: multi-currency FX fields.
    // original_* = what the employee entered; converted_* = home currency equivalent.
    // exchange_rate_id is nullable for legacy rows (back-filled at migration time).
    originalCurrency: text('original_currency').notNull().default('IDR'),
    originalAmount: numeric('original_amount', { precision: 14, scale: 2 }).notNull().default('0'),
    convertedCurrency: text('converted_currency'),
    convertedAmount: numeric('converted_amount', { precision: 14, scale: 2 }),
    exchangeRateId: uuid('exchange_rate_id').references(() => exchangeRates.id, {
      onDelete: 'set null',
    }),
    payoutAmount: numeric('payout_amount', { precision: 14, scale: 4 }),
    payoutCurrency: text('payout_currency'),
    // IDR-normalized amount for workflow template routing. Always stored in
    // IDR so template thresholds (e.g. amountIdr_gt: 5000000) are consistent
    // regardless of employee country or submission currency. Written at
    // submission time; NULL for draft/cancelled/rejected/approved rows.
    workflowAmount: numeric('workflow_amount', { precision: 16, scale: 2 }),
    workflowCurrency: text('workflow_currency'),
  },
  (t) => ({
    monthStatusIdx: index('reimbursement_claims_month_status_idx').on(t.month, t.status),
    employeeMonthIdx: index('reimbursement_claims_employee_month_idx').on(t.employeeId, t.month),
  }),
);

// AI-generated reports (monthly summaries, sheets exports, proof bundles).
// Status flips to 'ready' once fileUrl/text is populated.

export const leaveRequests = pgTable('leave_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  employeeId: uuid('employee_id')
    .notNull()
    .references(() => employees.id, { onDelete: 'cascade' }),
  leaveType: text('leave_type').notNull(),
  startDate: timestamp('start_date', { withTimezone: true }).notNull(),
  endDate: timestamp('end_date', { withTimezone: true }).notNull(),
  dayPortion: text('day_portion').notNull().default('full'),
  startDayPortion: text('start_day_portion'),
  endDayPortion: text('end_day_portion'),
  status: text('status').notNull().default('pending'),
  // Where this request originated: 'portal' (HR web UI) or 'google_calendar'
  // (auto-created from a calendar event). Used to prevent sync loops — a
  // calendar-originated leave doesn't create another calendar event on approval.
  sourceType: text('source_type').notNull().default('portal'),
  submittedAt: timestamp('submitted_at', { withTimezone: true })
    .notNull()
    .default(sql`now()`),
});

export const businessTravelRequests = pgTable('business_travel_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  employeeId: uuid('employee_id')
    .notNull()
    .references(() => employees.id, { onDelete: 'cascade' }),
  destination: text('destination').notNull(),
  isInternational: boolean('is_international').notNull().default(false),
  startDate: timestamp('start_date', { withTimezone: true }).notNull(),
  endDate: timestamp('end_date', { withTimezone: true }).notNull(),
  kmEstimate: integer('km_estimate'),
  currency: text('currency').notNull().default('IDR'),
  // Full FX trail, mirroring reimbursement_claims (HR-13). original_* is the
  // raw trip total (per-diem + vehicle); converted_* is the employee's home-
  // currency equivalent at the start_date historical rate; payout_* is the
  // amount delivered in the chosen payout currency. exchange_rate_id is
  // nullable when no conversion was needed (same-currency) or when the live
  // OpenExchangeRates fallback was used.
  originalAmount: numeric('original_amount', { precision: 14, scale: 2 }),
  originalCurrency: text('original_currency'),
  convertedAmount: numeric('converted_amount', { precision: 14, scale: 2 }),
  convertedCurrency: text('converted_currency'),
  exchangeRateId: uuid('exchange_rate_id').references(() => exchangeRates.id, {
    onDelete: 'set null',
  }),
  payoutAmount: numeric('payout_amount', { precision: 14, scale: 4 }),
  payoutCurrency: text('payout_currency'),
  status: text('status').notNull().default('pending'),
  submittedAt: timestamp('submitted_at', { withTimezone: true })
    .notNull()
    .default(sql`now()`),
});

// HR-23: Travel expense lines submitted for settlement after trip end.
// Each line captures the original receipt currency + the converted home-currency
// amount using the same FX pattern as reimbursement_claims (HR-13).
// lineStatus is used instead of `status` to avoid collision with the parent trip's status.

export const travelExpenseLines = pgTable(
  'travel_expense_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tripId: uuid('trip_id')
      .notNull()
      .references(() => businessTravelRequests.id, { onDelete: 'cascade' }),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    originalAmount: numeric('original_amount', { precision: 14, scale: 2 }).notNull(),
    originalCurrency: text('original_currency').notNull(),
    convertedAmount: numeric('converted_amount', { precision: 14, scale: 2 }).notNull(),
    convertedCurrency: text('converted_currency').notNull(),
    exchangeRateId: uuid('exchange_rate_id').references(() => exchangeRates.id, {
      onDelete: 'set null',
    }),
    expenseDate: date('expense_date').notNull(),
    vendor: text('vendor'),
    description: text('description'),
    receiptFileId: uuid('receipt_file_id'),
    lineStatus: text('line_status').notNull().default('draft'),
    rawOcrText: text('raw_ocr_text'),
    ocrConfidence: numeric('ocr_confidence', { precision: 4, scale: 3 }),
    ocrSource: text('ocr_source'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    index('idx_travel_expense_lines_trip_status').on(table.tripId, table.lineStatus),
    index('idx_travel_expense_lines_employee_date').on(table.employeeId, table.expenseDate),
  ],
);

// HR-23: Audit log for travel expense line and settlement events.
// Satisfies ISO 27001 A.12.4 — every state change writes an immutable row.
// expenseLineId is null for trip-level events (submit, cancel).

export const travelExpenseAuditLog = pgTable(
  'travel_expense_audit_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    actorId: uuid('actor_id').notNull(),
    actorRole: text('actor_role').notNull(),
    // actor_user_id added by migration 0039 — the users.id of the session that
    // triggered the action. Nullable for system-initiated events.
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    employeeId: uuid('employee_id').notNull(),
    tripId: uuid('trip_id').notNull(),
    expenseLineId: uuid('expense_line_id'),
    action: text('action').notNull(),
    fromStatus: text('from_status'),
    toStatus: text('to_status'),
    before: jsonb('before'),
    after: jsonb('after'),
    comment: text('comment'),
    ip: text('ip'),
    at: timestamp('at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    index('idx_travel_audit_trip_at').on(table.tripId, table.at),
    index('idx_travel_audit_actor_at').on(table.actorId, table.at),
    index('idx_travel_audit_actor_user_at').on(table.actorUserId, table.at),
  ],
);

// User-supplied estimate rows shown on the trip detail. Captured at trip-creation
// time so submitters can plan beyond auto-derived per-diem + vehicle rates
// (e.g. flights, hotels, visa fees). Distinct from travelExpenseLines, which are
// real post-trip receipts for settlement.

export const travelBreakdownItems = pgTable(
  'travel_breakdown_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tripId: uuid('trip_id')
      .notNull()
      .references(() => businessTravelRequests.id, { onDelete: 'cascade' }),
    category: text('category').notNull(),
    description: text('description'),
    itemDate: date('item_date'),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    currency: text('currency').notNull(),
    position: integer('position').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [index('idx_travel_breakdown_items_trip_position').on(table.tripId, table.position)],
);

// Per-diem rates: admin-configurable. One row per kind. Currency is a
// property of the rate (e.g. "international_daily = USD 35/day").

export const perDiemRates = pgTable('per_diem_rates', {
  id: uuid('id').primaryKey().defaultRandom(),
  kind: text('kind').notNull().unique(), // domestic_daily | international_daily | vehicle_km
  amount: integer('amount').notNull(),
  currency: text('currency').notNull().default('IDR'),
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .default(sql`now()`),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .default(sql`now()`),
});

export const claimCategories = pgTable('claim_categories', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: text('code').notNull().unique(),
  nameEn: text('name_en').notNull(),
  nameId: text('name_id').notNull(),
  color: text('color').notNull().default('#94a3b8'),
  sortOrder: integer('sort_order').notNull().default(0),
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .default(sql`now()`),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .default(sql`now()`),
});

export const workflowTemplates = pgTable('workflow_templates', {
  id: uuid('id').primaryKey().defaultRandom(),
  requestType: text('request_type').notNull(), // reimbursement | leave | travel | overtime | personal_data
  name: text('name').notNull(),
  conditions: text('conditions'), // JSON string, e.g. {"amountIdr_gt":5000000}
  priority: integer('priority').notNull().default(0), // higher priority wins when multiple match
  active: boolean('active').notNull().default(true),
  // Optional fallback approver when a step's resolver returns no one. If null,
  // the engine falls back to the first system_admin and marks the instance
  // unassigned so admins can reassign manually.
  fallbackApproverUserId: uuid('fallback_approver_user_id'),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .default(sql`now()`),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .default(sql`now()`),
});

export const workflowSteps = pgTable('workflow_steps', {
  id: uuid('id').primaryKey().defaultRandom(),
  templateId: uuid('template_id')
    .notNull()
    .references(() => workflowTemplates.id, { onDelete: 'cascade' }),
  stepOrder: integer('step_order').notNull(),
  name: text('name').notNull(),
  approverType: text('approver_type').notNull(), // direct_manager | manager_of_manager | role | specific_user | job_grade_at_least
  approverValue: text('approver_value'), // role id | user uuid | job_grade code
  slaHours: integer('sla_hours'),
});

export const workflowInstances = pgTable('workflow_instances', {
  id: uuid('id').primaryKey().defaultRandom(),
  templateId: uuid('template_id')
    .notNull()
    .references(() => workflowTemplates.id),
  requestType: text('request_type').notNull(),
  subjectId: uuid('subject_id').notNull(), // id of the claim/leave/travel row
  submittedByEmployeeId: uuid('submitted_by_employee_id').notNull(),
  currentStepOrder: integer('current_step_order').notNull().default(1),
  status: text('status').notNull().default('pending'), // pending | approved | rejected | cancelled
  currentApproverUserId: uuid('current_approver_user_id'),
  // Set when a step has slaHours; the cron escalates if now() > slaDueAt while still pending.
  slaDueAt: timestamp('sla_due_at', { withTimezone: true }),
  // True when no approver could be resolved at this step (and no fallback).
  unassigned: boolean('unassigned').notNull().default(false),
  // Stamped by the SLA cron when the instance is reassigned/escalated.
  escalatedAt: timestamp('escalated_at', { withTimezone: true }),
  escalationReason: text('escalation_reason'),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .default(sql`now()`),
  completedAt: timestamp('completed_at', { withTimezone: true }),
});

export const workflowDecisions = pgTable('workflow_decisions', {
  id: uuid('id').primaryKey().defaultRandom(),
  instanceId: uuid('instance_id')
    .notNull()
    .references(() => workflowInstances.id, { onDelete: 'cascade' }),
  stepOrder: integer('step_order').notNull(),
  resolvedApproverUserId: uuid('resolved_approver_user_id').notNull(),
  decision: text('decision').notNull(), // approved | rejected
  comment: text('comment'),
  decidedAt: timestamp('decided_at', { withTimezone: true })
    .notNull()
    .default(sql`now()`),
});

// ─── Payroll module ──────────────────────────────────────────────────────────
// All payroll math is data, not code. Components hold a JSON formula AST that
// references constants and bracket tables. Adding a new country or changing a
// rule = inserting rows, no deploy required.

export const leavePolicies = pgTable(
  'leave_policies',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // 'global' is the fallback that applies when no country-specific row
    // matches an employee's countryCode. 'country' rows must set countryCode.
    scope: text('scope').notNull().default('global'),
    countryCode: text('country_code').references(() => countries.code, {
      onUpdate: 'cascade',
      onDelete: 'cascade',
    }),
    baseAnnualQuota: numeric('base_annual_quota', { precision: 5, scale: 1 })
      .notNull()
      .default('14'),
    accrualDay: integer('accrual_day').notNull().default(15),
    carryCap: numeric('carry_cap', { precision: 5, scale: 1 }).notNull().default('28'),
    tenureMilestones: jsonb('tenure_milestones')
      .notNull()
      .default(
        sql`'[{"years":5,"bonus":1},{"years":10,"bonus":1},{"years":15,"bonus":1},{"years":20,"bonus":1}]'::jsonb`,
      ),
    specialQuotas: jsonb('special_quotas')
      .notNull()
      .default(
        sql`'{"sick_doc":2,"sick":1,"marriage":3,"bereave":2,"maternity":90,"paternity":2,"hajj":40}'::jsonb`,
      ),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    // Partial uniques keep one global row + at most one row per country.
    globalUnique: uniqueIndex('leave_policies_global_unique')
      .on(t.scope)
      .where(sql`${t.scope} = 'global'`),
    countryUnique: uniqueIndex('leave_policies_country_unique')
      .on(t.countryCode)
      .where(sql`${t.scope} = 'country'`),
  }),
);

export const leaveBalances = pgTable(
  'leave_balances',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    year: integer('year').notNull(),
    leaveType: text('leave_type').notNull(),
    accrued: numeric('accrued', { precision: 6, scale: 1 }).notNull().default('0'),
    used: numeric('used', { precision: 6, scale: 1 }).notNull().default('0'),
    carriedIn: numeric('carried_in', { precision: 6, scale: 1 }).notNull().default('0'),
    syncedAt: timestamp('synced_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    syncedAsOf: date('synced_as_of').notNull(),
    removedFromPolicyAt: timestamp('removed_from_policy_at', { withTimezone: true }),
  },
  (t) => ({
    unique: uniqueIndex('leave_balances_employee_year_type_unique').on(
      t.employeeId,
      t.year,
      t.leaveType,
    ),
    byEmployee: index('leave_balances_employee_idx').on(t.employeeId),
  }),
);

export const employeeLeaveOverrides = pgTable(
  'employee_leave_overrides',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    year: integer('year').notNull(),
    leaveType: text('leave_type').notNull(),
    quotaOverride: numeric('quota_override', { precision: 6, scale: 1 }),
    adjustment: numeric('adjustment', { precision: 6, scale: 1 }),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    unique: uniqueIndex('employee_leave_overrides_unique').on(t.employeeId, t.year, t.leaveType),
    byEmployee: index('employee_leave_overrides_employee_idx').on(t.employeeId),
  }),
);

// User-submitted feedback. Anyone can submit; admins curate by setting
// `doUpgrade` on items that describe a real pain point (those feed the
// self-upgrade plan phase).

export const leaveRequestAttachments = pgTable(
  'leave_request_attachments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    leaveRequestId: uuid('leave_request_id')
      .notNull()
      .references(() => leaveRequests.id, { onDelete: 'cascade' }),
    uploadedByUserId: uuid('uploaded_by_user_id')
      .notNull()
      .references(() => users.id),
    s3Bucket: text('s3_bucket').notNull(),
    s3Key: text('s3_key').notNull(),
    originalName: text('original_name').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    uploadedAt: timestamp('uploaded_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    requestIdx: index('leave_request_attachments_request_idx').on(t.leaveRequestId),
  }),
);

export const leaveAccrualEvents = pgTable(
  'leave_accrual_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    period: text('period').notNull(), // YYYY-MM (cron-run period)
    kind: text('kind').notNull(), // 'sync' | 'tenure_bonus' | 'carry_forward' | 'manual_adjust'
    asOf: date('as_of').notNull(),
    accruedTotal: numeric('accrued_total', { precision: 6, scale: 1 }).notNull(),
    delta: numeric('delta', { precision: 6, scale: 1 }).notNull(),
    details: jsonb('details'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    unique: uniqueIndex('leave_accrual_events_unique').on(t.employeeId, t.period, t.kind),
    byEmployee: index('leave_accrual_events_employee_idx').on(t.employeeId, t.period),
  }),
);

export const publicHolidays = pgTable(
  'public_holidays',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    countryCode: text('country_code').notNull(),
    date: date('date').notNull(),
    name: text('name').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    countryDateUnique: uniqueIndex('public_holidays_country_date_unique').on(t.countryCode, t.date),
    countryDateIdx: index('public_holidays_country_date_idx').on(t.countryCode, t.date),
  }),
);

export const calendarSyncMappings = pgTable(
  'calendar_sync_mappings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    leaveRequestId: uuid('leave_request_id').references(() => leaveRequests.id, {
      onDelete: 'set null',
    }),
    googleEventId: text('google_event_id').notNull(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    calendarId: text('calendar_id').notNull(), // employee email
    syncDirection: text('sync_direction').notNull(), // 'leave_to_calendar' | 'calendar_to_leave'
    lastSyncError: text('last_sync_error'),
    syncedAt: timestamp('synced_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    eventCalendarUnique: uniqueIndex('calendar_sync_event_calendar_unique').on(
      t.googleEventId,
      t.calendarId,
    ),
    leaveRequestIdx: index('calendar_sync_leave_request_idx').on(t.leaveRequestId),
    employeeIdx: index('calendar_sync_employee_idx').on(t.employeeId),
  }),
);

// Tracks active Google push notification channels per employee calendar.
// Google channels expire after ~7 days; a cron renews them before expiry.

export const calendarPushChannels = pgTable(
  'calendar_push_channels',
  {
    id: uuid('id').primaryKey().defaultRandom(), // also used as channel ID sent to Google
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    calendarId: text('calendar_id').notNull(), // employee email
    resourceId: text('resource_id').notNull(), // Google-assigned
    token: text('token').notNull(), // secret for verifying inbound webhooks
    expiration: timestamp('expiration', { withTimezone: true }).notNull(),
    // Incremental sync token from Google Calendar API. Used to fetch only
    // events that changed since the last webhook notification.
    syncToken: text('sync_token'),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    activeExpirationIdx: index('calendar_push_active_expiration_idx').on(t.active, t.expiration),
    calendarIdUnique: uniqueIndex('calendar_push_calendar_unique')
      .on(t.calendarId)
      .where(sql`${t.active} = true`),
  }),
);

export const calendarSyncEmployeeStatus = pgTable(
  'calendar_sync_employee_status',
  {
    employeeId: uuid('employee_id')
      .primaryKey()
      .references(() => employees.id, { onDelete: 'cascade' }),
    calendarId: text('calendar_id').notNull(),
    status: text('status').notNull().default('not_configured'),
    lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
    lastSuccessAt: timestamp('last_success_at', { withTimezone: true }),
    lastFailureAt: timestamp('last_failure_at', { withTimezone: true }),
    lastError: text('last_error'),
    activeChannelId: uuid('active_channel_id').references(() => calendarPushChannels.id, {
      onDelete: 'set null',
    }),
    channelExpiration: timestamp('channel_expiration', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    statusIdx: index('calendar_sync_employee_status_status_idx').on(t.status),
    calendarIdIdx: index('calendar_sync_employee_status_calendar_id_idx').on(t.calendarId),
    updatedAtIdx: index('calendar_sync_employee_status_updated_at_idx').on(t.updatedAt),
  }),
);

export const calendarSyncGuests = pgTable(
  'calendar_sync_guests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    guestEmployeeId: uuid('guest_employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    /** 0-based position (max 2, so max 3 guests). Controls ordering in UI. */
    position: integer('position').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    employeePositionIdx: uniqueIndex('calendar_sync_guests_employee_position_idx').on(
      t.employeeId,
      t.position,
    ),
    employeeGuestUniqueIdx: uniqueIndex('calendar_sync_guests_employee_guest_idx').on(
      t.employeeId,
      t.guestEmployeeId,
    ),
    guestEmployeeIdx: index('calendar_sync_guests_guest_employee_idx').on(t.guestEmployeeId),
  }),
);

export const employeeDocuments = pgTable(
  'employee_documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    uploadedByUserId: uuid('uploaded_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    // contract | id_document | certificate | other
    kind: text('kind').notNull().default('contract'),
    s3Bucket: text('s3_bucket').notNull(),
    s3Key: text('s3_key').notNull(),
    originalName: text('original_name').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    notes: text('notes'),
    uploadedAt: timestamp('uploaded_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    employeeUploadedIdx: index('employee_documents_employee_uploaded_idx').on(
      t.employeeId,
      t.uploadedAt,
    ),
  }),
);

export const outboundRequestLog = pgTable(
  'outbound_request_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    provider: text('provider').notNull(),
    operation: text('operation').notNull(),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    modelId: text('model_id'),
    status: text('status').notNull(), // 'success' | 'error'
    latencyMs: integer('latency_ms').notNull().default(0),
    inputTokens: bigint('input_tokens', { mode: 'number' }),
    outputTokens: bigint('output_tokens', { mode: 'number' }),
    costCents: bigint('cost_cents', { mode: 'number' }),
    httpStatus: integer('http_status'),
    errorMessage: text('error_message'),
    metadata: jsonb('metadata'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    byProviderCreated: index('outbound_request_log_provider_created_idx').on(
      t.provider,
      t.createdAt,
    ),
    byActorCreated: index('outbound_request_log_actor_created_idx').on(t.actorUserId, t.createdAt),
  }),
);
