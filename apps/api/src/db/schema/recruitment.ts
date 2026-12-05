import {
  pgTable,
  uuid,
  text,
  timestamp,
  integer,
  jsonb,
  date,
  pgEnum,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { users, costCenters } from './core';

// Roles mirror the prototype's 3 personas plus explicit director/system_admin.
// `interviewer` (added in HR-18 slice 3) carries no extra privileges by itself —
// it lets the eligible-interviewer typeahead pick non-management staff to sit
// on a panel without granting them HR-side write access.

export const jobOpeningStatusEnum = pgEnum('job_opening_status', ['open', 'on_hold', 'closed']);

export const employmentTypeEnum = pgEnum('employment_type', [
  'full_time',
  'part_time',
  'contract',
  'internship',
]);

export const jobOpenings = pgTable(
  'job_openings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    title: text('title').notNull(),
    department: text('department'),
    costCenterId: uuid('cost_center_id').references(() => costCenters.id, {
      onDelete: 'set null',
    }),
    description: text('description'),
    requirements: text('requirements'),
    location: text('location'),
    employmentType: employmentTypeEnum('employment_type').notNull().default('full_time'),
    status: jobOpeningStatusEnum('status').notNull().default('open'),
    createdByUserId: uuid('created_by_user_id')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    statusIdx: index('job_openings_status_idx').on(t.status),
    costCenterIdx: index('job_openings_cost_center_idx').on(t.costCenterId),
  }),
);

export const candidateStageEnum = pgEnum('candidate_stage', [
  'new',
  'interviewing',
  'offer_sent',
  'offer_accepted',
  'offer_declined',
  'hired',
  'rejected',
  'withdrawn',
]);

export const candidateFileKindEnum = pgEnum('candidate_file_kind', [
  'cv',
  'offer_letter',
  'reject_letter',
]);

export const interviewTypeEnum = pgEnum('interview_type', ['phone', 'video', 'onsite']);

export const feedbackRecommendationEnum = pgEnum('feedback_recommendation', [
  'hire',
  'no_hire',
  'maybe',
]);

// Round outcome lifecycle (HR-18 slice 3). `pending` is the initial state when
// HR schedules a round; HR moves it to `passed`/`failed` after collecting
// feedback (slice 4) or `cancelled` if the round never runs.

export const roundOutcomeEnum = pgEnum('round_outcome', [
  'pending',
  'passed',
  'failed',
  'cancelled',
]);

export const candidates = pgTable(
  'candidates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    fullName: text('full_name').notNull(),
    email: text('email').notNull().unique(),
    phone: text('phone'),
    positionApplied: text('position_applied').notNull(),
    jobOpeningId: uuid('job_opening_id').references(() => jobOpenings.id, {
      onDelete: 'set null',
    }),
    source: text('source'),
    notes: text('notes'),
    stage: candidateStageEnum('stage').notNull().default('new'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    stageIdx: index('candidates_stage_idx').on(t.stage),
    emailIdx: index('candidates_email_idx').on(t.email),
    jobOpeningIdx: index('candidates_job_opening_idx').on(t.jobOpeningId),
  }),
);

export const candidateFiles = pgTable(
  'candidate_files',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    candidateId: uuid('candidate_id')
      .notNull()
      .references(() => candidates.id, { onDelete: 'cascade' }),
    uploadedByUserId: uuid('uploaded_by_user_id').notNull(),
    kind: candidateFileKindEnum('kind').notNull().default('cv'),
    s3Bucket: text('s3_bucket').notNull(),
    s3Key: text('s3_key').notNull(),
    originalName: text('original_name').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    uploadedAt: timestamp('uploaded_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    candidateIdx: index('candidate_files_candidate_idx').on(t.candidateId),
  }),
);

export const candidateEvents = pgTable(
  'candidate_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    candidateId: uuid('candidate_id')
      .notNull()
      .references(() => candidates.id, { onDelete: 'restrict' }),
    eventType: text('event_type').notNull(),
    fromStage: candidateStageEnum('from_stage'),
    toStage: candidateStageEnum('to_stage'),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    payload: jsonb('payload')
      .notNull()
      .default(sql`'{}'::jsonb`),
    occurredAt: timestamp('occurred_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    candidateOccurredAtIdx: index('candidate_events_candidate_occurred_at_idx').on(
      t.candidateId,
      t.occurredAt,
    ),
    eventTypeIdx: index('candidate_events_event_type_idx').on(t.eventType),
  }),
);

export const cvSummaries = pgTable(
  'cv_summaries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    candidateFileId: uuid('candidate_file_id')
      .notNull()
      .references(() => candidateFiles.id, { onDelete: 'cascade' }),
    candidateId: uuid('candidate_id')
      .notNull()
      .references(() => candidates.id, { onDelete: 'cascade' }),
    keySkills: jsonb('key_skills')
      .notNull()
      .default(sql`'[]'::jsonb`),
    experienceYears: integer('experience_years'),
    education: jsonb('education'),
    languages: jsonb('languages'),
    achievements: jsonb('achievements'),
    rawSummary: text('raw_summary'),
    modelUsed: text('model_used').notNull(),
    status: text('status').notNull().default('pending'), // pending | completed | failed
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    candidateIdx: index('cv_summaries_candidate_idx').on(t.candidateId),
    fileIdx: index('cv_summaries_file_idx').on(t.candidateFileId),
  }),
);

export const interviews = pgTable(
  'interviews',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    candidateId: uuid('candidate_id')
      .notNull()
      .references(() => candidates.id, { onDelete: 'cascade' }),
    scheduledAt: timestamp('scheduled_at', { withTimezone: true }).notNull(),
    durationMinutes: integer('duration_minutes').notNull().default(60),
    interviewType: interviewTypeEnum('interview_type').notNull(),
    location: text('location'),
    notes: text('notes'),
    createdByUserId: uuid('created_by_user_id').notNull(),
    // Lifecycle fields added in HR-18 slice 3. `sequencePosition` ties a
    // scheduled round back to the candidate's snapshotted sequence; `roundOutcome`
    // tracks HR's pass/fail/cancel decision (set in slice 4).
    sequencePosition: integer('sequence_position'),
    roundOutcome: roundOutcomeEnum('round_outcome').notNull().default('pending'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancellationReason: text('cancellation_reason'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    candidateIdx: index('interviews_candidate_idx').on(t.candidateId),
    scheduledIdx: index('interviews_scheduled_idx').on(t.scheduledAt),
    roundOutcomeIdx: index('interviews_round_outcome_idx').on(t.roundOutcome),
  }),
);

export const interviewInterviewers = pgTable(
  'interview_interviewers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    interviewId: uuid('interview_id')
      .notNull()
      .references(() => interviews.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    // Excuse fields populated by HR in slice 4 when a panel member can't or
    // didn't submit feedback. Recording reason + actor lets the outcome
    // precondition check distinguish "missing" from "excused".
    excusedAt: timestamp('excused_at', { withTimezone: true }),
    excusedByUserId: uuid('excused_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    excusedReason: text('excused_reason'),
  },
  (t) => ({
    unique: uniqueIndex('interview_interviewers_unique').on(t.interviewId, t.userId),
  }),
);

export const interviewFeedback = pgTable(
  'interview_feedback',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    interviewId: uuid('interview_id')
      .notNull()
      .references(() => interviews.id, { onDelete: 'cascade' }),
    interviewerUserId: uuid('interviewer_user_id')
      .notNull()
      .references(() => users.id),
    rating: integer('rating').notNull(), // 1–5
    strengths: text('strengths'),
    weaknesses: text('weaknesses'),
    recommendation: feedbackRecommendationEnum('recommendation').notNull(),
    comments: text('comments'),
    submittedAt: timestamp('submitted_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    unique: uniqueIndex('interview_feedback_unique').on(t.interviewId, t.interviewerUserId),
  }),
);

// Reusable library of interview round templates (HR-18 slice 2). Templates are
// snapshotted onto candidates when HR moves them to interviewing, so later
// edits or archival never mutate in-flight pipelines.

export const roundTypeTemplates = pgTable(
  'round_type_templates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    description: text('description'),
    expectedMinutes: integer('expected_minutes').notNull(),
    createdByUserId: uuid('created_by_user_id')
      .notNull()
      .references(() => users.id),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    activeNameUnique: uniqueIndex('round_type_templates_name_active_unique')
      .on(t.name)
      .where(sql`${t.archivedAt} IS NULL`),
    archivedAtIdx: index('round_type_templates_archived_at_idx').on(t.archivedAt),
  }),
);

// Per-candidate snapshot of the round sequence (HR-18 slice 3). Template fields
// are copied at move-to-interviewing time so later template edits or archival
// never mutate in-flight pipelines.

export const candidateRoundSequence = pgTable(
  'candidate_round_sequence',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    candidateId: uuid('candidate_id')
      .notNull()
      .references(() => candidates.id, { onDelete: 'cascade' }),
    templateId: uuid('template_id')
      .notNull()
      .references(() => roundTypeTemplates.id),
    position: integer('position').notNull(),
    templateName: text('template_name').notNull(),
    templateDescription: text('template_description'),
    templateExpectedMinutes: integer('template_expected_minutes').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    candidateIdx: index('candidate_round_sequence_candidate_idx').on(t.candidateId),
    positionUnique: uniqueIndex('candidate_round_sequence_position_unique').on(
      t.candidateId,
      t.position,
    ),
  }),
);

// Offer delivery state (HR-18 slice 5). `queued` is the initial state when
// HR triggers Send Offer; the processor moves it to `delivered` on Resend
// success or `failed`/`bounced` on transient/permanent error.

export const offerDeliveryStateEnum = pgEnum('offer_delivery_state', [
  'queued',
  'delivered',
  'bounced',
  'failed',
]);

// One offer per candidate. Compensation fields (salary, bonus) are sensitive
// and only accessible to HR/system_admin via the candidate detail flow.

export const offers = pgTable(
  'offers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    candidateId: uuid('candidate_id')
      .notNull()
      .unique()
      .references(() => candidates.id, { onDelete: 'restrict' }),
    // Offer compensation is encrypted at rest (HR-42 Phase 3). Decrypt via
    // crypto.decryptNumber('offer', …, keyId); bonus is nullable so its
    // ciphertext is too. salaryCurrency stays cleartext (not sensitive).
    salaryAmountEncrypted: text('salary_amount_encrypted').notNull(),
    salaryCurrency: text('salary_currency').notNull(),
    bonusAmountEncrypted: text('bonus_amount_encrypted'),
    keyId: text('key_id').notNull(),
    startDate: date('start_date').notNull(),
    letterS3Bucket: text('letter_s3_bucket').notNull(),
    letterS3Key: text('letter_s3_key').notNull(),
    deliveryState: offerDeliveryStateEnum('delivery_state').notNull().default('queued'),
    declineReason: text('decline_reason'),
    sentByUserId: uuid('sent_by_user_id')
      .notNull()
      .references(() => users.id),
    sentAt: timestamp('sent_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    declinedAt: timestamp('declined_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    deliveryError: text('delivery_error'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    candidateIdx: index('offers_candidate_idx').on(t.candidateId),
    deliveryStateIdx: index('offers_delivery_state_idx').on(t.deliveryState),
  }),
);

// HR pass/fail/cancel decisions per interview (HR-18 slice 4 uses this table;
// declared in slice 3's migration so the slice 4 controller can write to it
// without another schema bump).

export const interviewRoundOutcomes = pgTable('interview_round_outcomes', {
  id: uuid('id').primaryKey().defaultRandom(),
  interviewId: uuid('interview_id')
    .notNull()
    .unique()
    .references(() => interviews.id, { onDelete: 'cascade' }),
  outcome: roundOutcomeEnum('outcome').notNull(),
  decidedByUserId: uuid('decided_by_user_id')
    .notNull()
    .references(() => users.id),
  notes: text('notes'),
  decidedAt: timestamp('decided_at', { withTimezone: true })
    .notNull()
    .default(sql`now()`),
});

// ─── Leave management ───────────────────────────────────────────────────────
// Stateless continuous-accrual model. Single global policy row drives the
// formula; per-(employee, year, leave_type) snapshots back the /leave
// dashboard; append-only events table keeps the audit trail idempotent.
