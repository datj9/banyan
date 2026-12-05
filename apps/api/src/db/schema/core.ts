import {
  pgTable,
  uuid,
  text,
  timestamp,
  boolean,
  integer,
  bigint,
  jsonb,
  pgEnum,
  index,
  uniqueIndex,
  primaryKey,
  date,
  check,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { candidates } from './recruitment';

// Roles mirror the prototype's 3 personas plus explicit director/system_admin.
// `interviewer` (added in HR-18 slice 3) carries no extra privileges by itself —
// it lets the eligible-interviewer typeahead pick non-management staff to sit
// on a panel without granting them HR-side write access.

export const roleEnum = pgEnum('role', [
  'employee',
  'manager',
  'hr',
  'director',
  'system_admin',
  'finance',
  'interviewer',
]);

export const employmentStatusEnum = pgEnum('employment_status', [
  'permanent',
  'probation',
  'contract_1',
  'contract_2',
  'contract_3',
  'contract_4',
  'contract_5',
  'internship',
  // HR-18 slice 6: transient status while the Become-an-Employee wizard is in
  // progress. Draft employees carry active=false so the payroll runner and
  // default employee list both ignore them; the wizard's activate step flips
  // them to the captured target status (permanent, probation, contract_*).
  'draft',
]);

// job_grade is a text + FK to job_grades(code). Baseline codes (c_level …
// associate) are seeded by migration 0008 to preserve back-compat with the
// retired enum, but admins can add/rename via /admin/job-grades.

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: text('email').notNull().unique(),
    passwordHash: text('password_hash').notNull(),
    role: roleEnum('role').notNull().default('employee'),
    employeeId: uuid('employee_id').references(() => employees.id, {
      onDelete: 'set null',
    }),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    // HR-42: the TOTP seed is encrypted at rest. A plaintext seed lets any DB
    // reader mint valid 2FA codes, defeating the step-up the audit relies on.
    // The bare-base32 secret is encrypted via the 'pii' crypto key domain;
    // `totpKeyId` is the provider/key tag needed to decrypt it later.
    totpSecretEncrypted: text('totp_secret_encrypted'),
    totpKeyId: text('totp_key_id'),
    totpEnabled: boolean('totp_enabled').notNull().default(false),
    totpEnabledAt: timestamp('totp_enabled_at', { withTimezone: true }),
    // Recovery codes are already argon2 hashes (irreversible), but we keep them
    // out of plaintext too: the JSON array of hashes is encrypted into one blob.
    totpRecoveryCodesEncrypted: text('totp_recovery_codes_encrypted'),
    googleId: text('google_id').unique(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    emailIdx: index('users_email_idx').on(t.email),
  }),
);

export const costCenters = pgTable('cost_centers', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull().unique(),
  active: boolean('active').notNull().default(true),
});

export const employees = pgTable(
  'employees',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    employeeCode: text('employee_code').notNull().unique(),
    fullName: text('full_name').notNull(),
    email: text('email').notNull().unique(),
    phone: text('phone'),
    jobGrade: text('job_grade').notNull(),
    title: text('title'),
    employmentStatus: employmentStatusEnum('employment_status').notNull(),
    costCenterId: uuid('cost_center_id').references(() => costCenters.id),
    managerId: uuid('manager_id').references((): AnyPgColumn => employees.id, {
      onDelete: 'set null',
    }),
    joinDate: timestamp('join_date', { withTimezone: true }).notNull(),
    separationDate: timestamp('separation_date', { withTimezone: true }),
    // Absolute end-of-probation date. NULL = grandfathered (treated as already
    // past probation). Set on invite as joinDate + country.defaultProbationDays
    // unless overridden. Authoritative for leave-accrual gating.
    probationEndDate: timestamp('probation_end_date', { withTimezone: true }),
    npwpEncrypted: text('npwp_encrypted'),
    ktpEncrypted: text('ktp_encrypted'),
    bankName: text('bank_name'),
    bankAccountEncrypted: text('bank_account_encrypted'),
    salaryCurrency: text('salary_currency').notNull().default('IDR'),
    countryCode: text('country_code').notNull().default('ID'),
    defaultPayoutCurrency: text('default_payout_currency'),
    dateFormat: text('date_format').default('DD/MM/YYYY'),
    active: boolean('active').notNull().default(true),
    // HR-18 slice 6: optional link back to the candidate row this employee was
    // promoted from. The partial unique index in the migration ensures one
    // candidate can map to at most one employee.
    candidateId: uuid('candidate_id').references((): AnyPgColumn => candidates.id, {
      onDelete: 'set null',
    }),
    // Indonesian: Jenis kelamin (L = Laki-laki, P = Perempuan)
    gender: text('gender'),
    // ── PII at rest (HR-42) ──────────────────────────────────────────────────
    // The fields below are special-category / contact PII. Each is encrypted via
    // the 'pii' crypto key domain into a `*Encrypted` text column; the plaintext
    // columns are retained for schema/back-compat but are written NULL going
    // forward. `piiKeyId` is the single provider/key tag for every encrypted PII
    // column on this row (one keyId per row keeps decrypt + rotation simple).
    piiKeyId: text('pii_key_id'),
    // Indonesian: Tanggal lahir. Plaintext `date` retained but no longer written
    // (NULL going forward); the value lives encrypted in `dobEncrypted`.
    dateOfBirth: date('date_of_birth'),
    dobEncrypted: text('dob_encrypted'),
    // Non-PII birthday derivation (HR-42). The company-wide birthday calendar only
    // needs month + day, never the age-revealing year — so the year stays encrypted
    // in `dobEncrypted` while month/day live in the clear for SQL filtering/sorting.
    // Derived from dateOfBirth on every write by `encryptEmployeePii`.
    birthMonth: integer('birth_month'),
    birthDay: integer('birth_day'),
    // Indonesian: Tempat lahir
    placeOfBirth: text('place_of_birth'),
    // Indonesian: Asal daerah / kota asal
    hometown: text('hometown'),
    // Indonesian: Agama (special-category PII)
    religion: text('religion'),
    religionEncrypted: text('religion_encrypted'),
    // Indonesian: Pendidikan terakhir (e.g. S1, SMA)
    lastEducation: text('last_education'),
    // Indonesian: Alamat sesuai KTP
    idCardAddress: text('id_card_address'),
    idCardAddressEncrypted: text('id_card_address_encrypted'),
    // Indonesian: Alamat domisili
    residentialAddress: text('residential_address'),
    residentialAddressEncrypted: text('residential_address_encrypted'),
    // Indonesian: Nama pemilik rekening bank
    bankAccountHolderName: text('bank_account_holder_name'),
    bankAccountHolderNameEncrypted: text('bank_account_holder_name_encrypted'),
    // Indonesian: Dasar gaji: gross atau net
    salaryBasis: text('salary_basis'),
    // Indonesian: No. BPJS Kesehatan (opsional)
    bpjsKesehatanNo: text('bpjs_kesehatan_no'),
    bpjsKesehatanNoEncrypted: text('bpjs_kesehatan_no_encrypted'),
    // Indonesian: No. BPJS Ketenagakerjaan / TK (opsional)
    bpjsKetenagakerjaanNo: text('bpjs_ketenagakerjaan_no'),
    bpjsKetenagakerjaanNoEncrypted: text('bpjs_ketenagakerjaan_no_encrypted'),
    // Indonesian: Nama kontak darurat
    emergencyContactName: text('emergency_contact_name'),
    emergencyContactNameEncrypted: text('emergency_contact_name_encrypted'),
    // Indonesian: No. telepon kontak darurat
    emergencyContactNumber: text('emergency_contact_number'),
    emergencyContactNumberEncrypted: text('emergency_contact_number_encrypted'),
    // Indonesian: Hubungan kontak darurat (mis. istri, orang tua)
    emergencyContactRelation: text('emergency_contact_relation'),
    emergencyContactRelationEncrypted: text('emergency_contact_relation_encrypted'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    codeIdx: index('employees_code_idx').on(t.employeeCode),
    statusIdx: index('employees_status_idx').on(t.employmentStatus),
    costCenterIdx: index('employees_cost_center_idx').on(t.costCenterId),
  }),
);

// Salary components: ciphertext only, encryption handled in app layer.

export const salaryComponents = pgTable(
  'salary_components',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    fieldName: text('field_name').notNull(), // basic_salary, allowance_*, etc.
    ciphertext: text('ciphertext').notNull(), // AES-256-GCM envelope blob (base64)
    keyId: text('key_id').notNull(), // master key version at encrypt time
    encryptedAt: timestamp('encrypted_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    encryptedBy: uuid('encrypted_by').notNull(),
  },
  (t) => ({
    empFieldIdx: index('salary_emp_field_idx').on(t.employeeId, t.fieldName),
  }),
);

// Append-only audit log for every sensitive read/write — the single sensitive-
// access trail (HR-42). Every read of a sensitive value by EVERY role (incl
// system_admin and an employee reading their OWN data) writes one row here.
//
// `category` widens the original salary-only `fieldName` to the full sensitive
// taxonomy so PII / offer comp / payslip reads share one queryable trail.
// `viewerIsSelf` flags self-service reads (employee viewing their own data) so
// they are distinguishable from staff access without losing the audit row.
// `at` is the only value stored — NEVER the plaintext itself.

export const salaryAccessLog = pgTable('salary_access_log', {
  id: uuid('id').primaryKey().defaultRandom(),
  actorId: uuid('actor_id').notNull(),
  employeeId: uuid('employee_id').notNull(),
  fieldName: text('field_name').notNull(),
  // Sensitive-data taxonomy: salary | bank_account | tax_id | payslip_totals |
  // offer_comp | pii_dob | pii_address | pii_bpjs | pii_emergency_contact |
  // pii_national_id | pii_document | employer_bank_account | candidate_pii.
  // Nullable for back-compat with rows written before HR-42 (those carry only
  // fieldName); new writes always set it.
  category: text('category'),
  action: text('action').notNull(), // read | write | bulk_export | pay_run_calculate | admin_view
  reasonCode: text('reason_code').notNull(),
  // True when the actor is the employee whose data this is (self-service read).
  viewerIsSelf: boolean('viewer_is_self').notNull().default(false),
  mfaAgeSec: integer('mfa_age_sec'),
  ip: text('ip'),
  sessionId: text('session_id'),
  at: timestamp('at', { withTimezone: true })
    .notNull()
    .default(sql`now()`),
});

// Append-only audit trail for the leave-request lifecycle. Accrual events
// stay in leave_accrual_events; this table is for the human decisions
// (create/approve/reject/cancel) that we need to surface in admin and
// employee-facing audit views.

export const refreshTokens = pgTable('refresh_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull(),
  issuedAt: timestamp('issued_at', { withTimezone: true })
    .notNull()
    .default(sql`now()`),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  userAgent: text('user_agent'),
  ip: text('ip'),
});

// Placeholder module tables — fleshed out when each module is built.

export const receiptFiles = pgTable('receipt_files', {
  id: uuid('id').primaryKey().defaultRandom(),
  claimId: uuid('claim_id').notNull(),
  uploadedByUserId: uuid('uploaded_by_user_id').notNull(),
  s3Bucket: text('s3_bucket').notNull(),
  s3Key: text('s3_key').notNull(),
  originalName: text('original_name').notNull(),
  contentType: text('content_type').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  uploadedAt: timestamp('uploaded_at', { withTimezone: true })
    .notNull()
    .default(sql`now()`),
});

// ─── Exchange rates (HR-13) ───────────────────────────────────────────────────
// Admin-managed FX table. `source` = 'manual' for all HR-13 rows.
// Unique on (from_currency, to_currency, effective_date).
// `updated_at` is set on upsert to track the last time a rate was changed.

export const generatedReports = pgTable(
  'generated_reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    type: text('type').notNull(), // monthly_summary | sheets_export | proof_bundle
    month: text('month').notNull(), // YYYY-MM
    employeeId: uuid('employee_id').references(() => employees.id, { onDelete: 'set null' }),
    fileUrl: text('file_url'),
    summaryText: text('summary_text'),
    status: text('status').notNull().default('processing'),
    metadata: jsonb('metadata'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    monthTypeIdx: index('generated_reports_month_type_idx').on(t.month, t.type),
  }),
);

export const jobGrades = pgTable('job_grades', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  category: text('category').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .default(sql`now()`),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .default(sql`now()`),
});

export const countries = pgTable('countries', {
  code: text('code').primaryKey(),
  name: text('name').notNull(),
  currency: text('currency').notNull(),
  fiscalYearStart: text('fiscal_year_start').notNull().default('01-01'),
  // Default probation length applied at onboarding; per-employee override in
  // employees.probation_end_date. Country default is the only HR-tunable.
  defaultProbationDays: integer('default_probation_days').notNull().default(90),
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .default(sql`now()`),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .default(sql`now()`),
});

// Append-only versioned constants (PTKP, BPJS caps, deductions, *_map_* indices).

export const userRoles = pgTable(
  'user_roles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: roleEnum('role').notNull(),
    createdBy: uuid('created_by').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    userRoleUniqueIdx: uniqueIndex('user_roles_user_role_idx').on(t.userId, t.role),
    userIdIdx: index('user_roles_user_id_idx').on(t.userId),
  }),
);

export const roleRoutePermissions = pgTable(
  'role_route_permissions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    role: roleEnum('role').notNull(),
    routeKey: text('route_key').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    roleRouteUniqueIdx: uniqueIndex('role_route_permissions_role_route_idx').on(t.role, t.routeKey),
  }),
);

export const permissionAuditLog = pgTable('permission_audit_log', {
  id: uuid('id').primaryKey().defaultRandom(),
  actorUserId: uuid('actor_user_id').notNull(),
  actorEmail: text('actor_email').notNull(),
  role: roleEnum('role').notNull(),
  routeKey: text('route_key').notNull(),
  action: text('action').notNull(), // 'grant' | 'revoke'
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .default(sql`now()`),
});

// Per-user monthly LLM spend accumulator. Updated via INSERT ... ON CONFLICT
// after every accounted AI call so LlmBudgetService can enforce the
// organization_settings AI budget cap cheaply.
//
// `year_month` is a literal 'YYYY-MM' UTC slice — we deliberately don't store
// a timestamptz here because every roll-over is logical (calendar month), not
// time-zoned; storing the string keeps the lookup index-only.

export const userFeedback = pgTable(
  'user_feedback',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    submittedByUserId: uuid('submitted_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    // Snapshot the email + role so feedback survives user deletion and we
    // can show the role at submission time even if the user later changes role.
    submittedByEmail: text('submitted_by_email').notNull(),
    submittedByRole: text('submitted_by_role').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    doUpgrade: boolean('do_upgrade').notNull().default(false),
    submittedAt: timestamp('submitted_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    submittedAtIdx: index('user_feedback_submitted_at_idx').on(t.submittedAt),
    doUpgradeIdx: index('user_feedback_do_upgrade_idx').on(t.doUpgrade, t.submittedAt),
    userIdx: index('user_feedback_user_idx').on(t.submittedByUserId, t.submittedAt),
  }),
);

// Phase 2 of self system upgrade: LLM drafts a plan from feedback marked
// for upgrade. Phase 3 (still partial): once confirmed, the LLM produces
// a structured patch (file edits) the admin can review before any MR is
// opened.

export const upgradePlans = pgTable(
  'upgrade_plans',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    title: text('title').notNull(),
    planMd: text('plan_md').notNull(),
    // draft → confirmed → applied; archived = soft delete from any state.
    status: text('status').notNull().default('draft'),
    llmModel: text('llm_model').notNull(),
    patchJson: jsonb('patch_json'),
    patchGeneratedAt: timestamp('patch_generated_at', { withTimezone: true }),
    mrUrl: text('mr_url'),
    generatedByUserId: uuid('generated_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    generatedAt: timestamp('generated_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    appliedAt: timestamp('applied_at', { withTimezone: true }),
  },
  (t) => ({
    statusIdx: index('upgrade_plans_status_idx').on(t.status, t.generatedAt),
    generatedAtIdx: index('upgrade_plans_generated_at_idx').on(t.generatedAt),
  }),
);

export const upgradePlanFeedback = pgTable(
  'upgrade_plan_feedback',
  {
    planId: uuid('plan_id')
      .notNull()
      .references(() => upgradePlans.id, { onDelete: 'cascade' }),
    feedbackId: uuid('feedback_id')
      .notNull()
      .references(() => userFeedback.id, { onDelete: 'cascade' }),
  },
  (t) => ({
    pk: uniqueIndex('upgrade_plan_feedback_pk').on(t.planId, t.feedbackId),
    feedbackIdx: index('upgrade_plan_feedback_feedback_idx').on(t.feedbackId),
  }),
);

// ─── Google Calendar sync ───────────────────────────────────────────────────
// Bidirectional sync between leave requests and Google Calendar events.
// A service account with domain-wide delegation impersonates each employee to
// create/delete events and receive push notifications.

// Core idempotency table linking leave requests to Google Calendar events.
// Prevents duplicates in both directions.
// HR-6: leave request file attachments
// Mirrors receipt_files / candidate_files — one row per uploaded file.

export const llmUsageMonthly = pgTable(
  'llm_usage_monthly',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    yearMonth: text('year_month').notNull(),
    inputTokens: bigint('input_tokens', { mode: 'number' }).notNull().default(0),
    outputTokens: bigint('output_tokens', { mode: 'number' }).notNull().default(0),
    costCents: bigint('cost_cents', { mode: 'number' }).notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.userId, t.yearMonth] }),
    yearMonthIdx: index('llm_usage_monthly_year_month_idx').on(t.yearMonth),
  }),
);

// Per-request audit trail for OUTBOUND calls to LLM providers and other
// third-party services (Gemini/OpenRouter/LiteLLM, Google Calendar, Vision OCR,
// OpenExchangeRates, S3/MinIO, …). Distinct from llm_usage_monthly, which only
// keeps a monthly cost accumulator for budget enforcement: this table records
// one row per call with provider, operation, latency, status, and — for LLM
// calls — token counts and cost.
//
// We deliberately do NOT store prompt/response bodies here (PII + size). The
// optional `metadata` jsonb is for small, non-sensitive context (mode, content
// type, target calendar id, fx pair, …). Rows are append-only and pruned by a
// future retention job.

// Single-row table holding organisation-wide display settings (logo, company
// name). Admins upsert the one row; the public endpoint reads it so the login
// page can render the logo without authentication.
export const organizationSettings = pgTable(
  'organization_settings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyName: text('company_name').notNull().default('Your Company'),
    logoKey: text('logo_key'),
    logoContentType: text('logo_content_type'),
    allowGoogleLogin: boolean('allow_google_login').notNull().default(false),
    aiBudgetType: text('ai_budget_type').notNull().default('per_user'),
    aiBudgetUsdCentsPerUserMonth: integer('ai_budget_usd_cents_per_user_month')
      .notNull()
      .default(50),
    aiBudgetUsdCentsOrgMonth: integer('ai_budget_usd_cents_org_month').notNull().default(5000),
    updatedBy: uuid('updated_by').references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    aiBudgetTypeCheck: check(
      'organization_settings_ai_budget_type_check',
      sql`${t.aiBudgetType} in ('per_user', 'org_pool')`,
    ),
  }),
);

// Single-row table persisting the active LLM provider configuration.
// Admins upsert via the admin/llm-config endpoint. When no row exists the
// application falls back to process.env (back-compat). The API key is never
// stored in plaintext — it is encrypted via the CryptoProvider 'llm' domain
// and only the ciphertext + keyId are persisted (A.10.1.1).
export const llmProviderConfig = pgTable(
  'llm_provider_config',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    fastModel: text('fast_model').notNull(),
    baseUrl: text('base_url'),
    apiKeyCipher: text('api_key_cipher'),
    apiKeyKeyId: text('api_key_key_id'),
    updatedBy: uuid('updated_by').references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    providerCheck: check(
      'llm_provider_config_provider_check',
      sql`${t.provider} in ('gemini', 'openai', 'claude', 'openai-compatible', 'anthropic-compatible')`,
    ),
  }),
);
