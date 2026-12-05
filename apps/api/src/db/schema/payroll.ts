import {
  pgTable,
  uuid,
  text,
  timestamp,
  boolean,
  integer,
  numeric,
  jsonb,
  date,
  index,
  uniqueIndex,
  check,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { employees, countries } from './core';

// Roles mirror the prototype's 3 personas plus explicit director/system_admin.
// `interviewer` (added in HR-18 slice 3) carries no extra privileges by itself —
// it lets the eligible-interviewer typeahead pick non-management staff to sit
// on a panel without granting them HR-side write access.

export const payrollConstants = pgTable(
  'payroll_constants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    countryCode: text('country_code')
      .notNull()
      .references(() => countries.code, { onUpdate: 'cascade' }),
    key: text('key').notNull(),
    value: numeric('value', { precision: 18, scale: 4 }).notNull(),
    effectiveFrom: date('effective_from').notNull(),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    unique: uniqueIndex('payroll_constants_unique').on(t.countryCode, t.key, t.effectiveFrom),
    byCountryKey: index('payroll_constants_country_key_idx').on(t.countryCode, t.key),
  }),
);

export const taxBrackets = pgTable(
  'tax_brackets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    code: text('code').notNull(),
    countryCode: text('country_code')
      .notNull()
      .references(() => countries.code, { onUpdate: 'cascade' }),
    kind: text('kind').notNull(), // 'marginal' | 'flat'
    effectiveFrom: date('effective_from').notNull(),
    rows: jsonb('rows').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    unique: uniqueIndex('tax_brackets_unique').on(t.code, t.effectiveFrom),
    byCountry: index('tax_brackets_country_idx').on(t.countryCode),
  }),
);

export const payrollComponents = pgTable(
  'payroll_components',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    countryCode: text('country_code')
      .notNull()
      .references(() => countries.code, { onUpdate: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    kind: text('kind').notNull(), // 'earning' | 'deduction' | 'employer_cost' | 'computed'
    formula: jsonb('formula').notNull(),
    displayOrder: integer('display_order').notNull().default(0),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    unique: uniqueIndex('payroll_components_unique').on(t.countryCode, t.code),
  }),
);

// Per-employee payroll inputs. Distinct from the legacy `salary_components`
// blob — that one is preserved for back-compat but not read by the calculator.

export const employeePayrollProfiles = pgTable('employee_payroll_profiles', {
  employeeId: uuid('employee_id')
    .primaryKey()
    .references(() => employees.id, { onDelete: 'cascade' }),
  countryCode: text('country_code')
    .notNull()
    .references(() => countries.code, { onUpdate: 'cascade' }),
  baseSalaryEncrypted: text('base_salary_encrypted').notNull(),
  keyId: text('key_id').notNull(),
  ptkpStatus: text('ptkp_status').notNull().default('TK/0'), // ID-specific; '' for non-ID
  dependents: integer('dependents').notNull().default(0),
  regionCode: text('region_code').notNull().default(''), // VN-specific (I/II/III/IV); '' for ID
  bankName: text('bank_name'),
  bankAccountEncrypted: text('bank_account_encrypted'),
  taxIdEncrypted: text('tax_id_encrypted'),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .default(sql`now()`),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .default(sql`now()`),
});

export const payRuns = pgTable(
  'pay_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    countryCode: text('country_code')
      .notNull()
      .references(() => countries.code),
    period: text('period').notNull(), // 'YYYY-MM'
    // Inclusive [startDate, endDate] window the run covers. Defaults to the
    // 1st and last calendar day of `period` on create. Editable while draft.
    startDate: date('start_date'),
    endDate: date('end_date'),
    status: text('status').notNull().default('draft'), // draft | calculated | released | posted
    totals: jsonb('totals'),
    createdBy: uuid('created_by').notNull(),
    calculatedAt: timestamp('calculated_at', { withTimezone: true }),
    releasedAt: timestamp('released_at', { withTimezone: true }),
    releasedBy: uuid('released_by'),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    unique: uniqueIndex('pay_runs_unique').on(t.countryCode, t.period),
  }),
);

export const payslips = pgTable(
  'payslips',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    payRunId: uuid('pay_run_id')
      .notNull()
      .references(() => payRuns.id, { onDelete: 'cascade' }),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    currency: text('currency').notNull(),
    // Payslip totals are encrypted at rest (HR-42 Phase 3). Each row carries a
    // shared keyId; decrypt via crypto.decryptNumber('payslip', …, keyId).
    // Never SQL-SUM these — run totals are aggregated in app code after decrypt.
    grossEncrypted: text('gross_encrypted').notNull(),
    totalDeductionsEncrypted: text('total_deductions_encrypted').notNull(),
    totalEmployerCostEncrypted: text('total_employer_cost_encrypted').notNull(),
    netPayEncrypted: text('net_pay_encrypted').notNull(),
    keyId: text('key_id').notNull(),
    // HR-43: per-payslip PDF password, encrypted at rest using the 'payslip'
    // key domain (same domain as the numeric totals — shared key, see crypto.port.ts).
    // Null until the pay run is released and generatePayslipPassword() runs.
    pdfPasswordEncrypted: text('pdf_password_encrypted'),
    // HR-43: keyId for the PDF password ciphertext above. Stored separately from
    // the totals `keyId` because the password is encrypted independently and may
    // be produced by a different provider/key version (e.g. after an OpenBao
    // cutover). Decrypt pdfPasswordEncrypted with THIS keyId, not the totals one.
    pdfPasswordKeyId: text('pdf_password_key_id'),
    // HR-43: timestamp set by the payslip-password queue processor after the
    // password email is successfully delivered. Null until the email is sent.
    // Used for idempotency: processor skips send if non-null.
    passwordEmailedAt: timestamp('password_emailed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    unique: uniqueIndex('payslips_unique').on(t.payRunId, t.employeeId),
  }),
);

// Per-country string key-value settings (bank name, account, code, etc.).
// Uses text value — not payroll_constants which is numeric(18,4).

export const payrollSettings = pgTable(
  'payroll_settings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    countryCode: text('country_code')
      .notNull()
      .references(() => countries.code, { onUpdate: 'cascade' }),
    key: text('key').notNull(),
    value: text('value').notNull(),
  },
  (t) => ({
    unique: uniqueIndex('payroll_settings_unique').on(t.countryCode, t.key),
  }),
);

export const payslipLines = pgTable(
  'payslip_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    payslipId: uuid('payslip_id')
      .notNull()
      .references(() => payslips.id, { onDelete: 'cascade' }),
    componentCode: text('component_code').notNull(),
    kind: text('kind').notNull(),
    // Line amount + the salary-derived inputs snapshot are encrypted at rest
    // (HR-42 Phase 3). formulaSnapshot stays cleartext — it's only the formula
    // AST, no PII. amount decrypts via crypto.decryptNumber('payslip', …, keyId);
    // inputsSnapshot via crypto.decrypt('payslip', …, keyId) → JSON.parse.
    amountEncrypted: text('amount_encrypted').notNull(),
    formulaSnapshot: jsonb('formula_snapshot').notNull(),
    inputsSnapshotEncrypted: text('inputs_snapshot_encrypted').notNull(),
    keyId: text('key_id').notNull(),
    displayOrder: integer('display_order').notNull(),
    // Reserved: no writer sets this yet. payroll.runner.ts is untouched by MR A,
    // so every row (old and new) reads back the column default of 1 regardless
    // of which engine actually produced the line. A follow-up MR wires
    // CURRENT_AST_VERSION through the runner; only then does this column tag
    // the ENGINE (not the AST shape) that produced a given line. Ops are
    // append-only and never change semantics, so a v1-tagged snapshot still
    // evaluates identically under a later engine. See docs/adr/0001.
    formulaVersion: integer('formula_version').notNull().default(1),
  },
  (t) => ({
    byPayslip: index('payslip_lines_payslip_idx').on(t.payslipId),
  }),
);

// Per-country declaration of the employee inputs a payroll formula may read.
// Adding a country's categorical input is a data operation, not a migration.
export const countryPayrollAttributes = pgTable(
  'country_payroll_attributes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    countryCode: text('country_code')
      .notNull()
      .references(() => countries.code, { onUpdate: 'cascade' }),
    key: text('key').notNull(),
    type: text('type').notNull(), // 'number' | 'enum' | 'bool'
    enumValues: jsonb('enum_values'), // string[]; NULL unless type='enum'
    required: boolean('required').notNull().default(false),
    label: text('label').notNull(),
    displayOrder: integer('display_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    unique: uniqueIndex('country_payroll_attributes_unique').on(t.countryCode, t.key),
    typeCheck: check(
      'country_payroll_attributes_type_check',
      sql`${t.type} in ('number', 'enum', 'bool')`,
    ),
    enumCheck: check(
      'country_payroll_attributes_enum_check',
      sql`${t.type} <> 'enum' or (${t.enumValues} is not null and jsonb_array_length(${t.enumValues}) > 0)`,
    ),
  }),
);

// Per-employee attribute values. Typing is enforced by the schema table above,
// not by the column. NEVER store salary or any encrypted field here.
// Written by NOTHING in MR A — backfilled once, inert until MR B.
export const employeePayrollAttributes = pgTable(
  'employee_payroll_attributes',
  {
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    value: text('value').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    uq: uniqueIndex('employee_payroll_attributes_uq').on(t.employeeId, t.key),
    byEmployee: index('employee_payroll_attributes_employee_idx').on(t.employeeId),
  }),
);

// Per-(run, employee) inputs that the calculator consumes. Today only stores
// working-days override; standardWorkingDays is denormalized so the UI can
// show the factor without recomputing from the run dates. A row is created
// only when HR has loaded the preview at least once — absence ≡ "use default".

export const payRunEmployeeInputs = pgTable(
  'pay_run_employee_inputs',
  {
    payRunId: uuid('pay_run_id')
      .notNull()
      .references(() => payRuns.id, { onDelete: 'cascade' }),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    workingDays: numeric('working_days', { precision: 6, scale: 2 }).notNull(),
    standardWorkingDays: numeric('standard_working_days', { precision: 6, scale: 2 }).notNull(),
    overridden: boolean('overridden').notNull().default(false),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    pk: uniqueIndex('pay_run_employee_inputs_pk').on(t.payRunId, t.employeeId),
    byRun: index('pay_run_employee_inputs_run_idx').on(t.payRunId),
  }),
);

// One-off bonuses / deductions attached to a single run, applied per employee.
// E.g. "Annual bonus 2026" earning, +5,000,000 IDR for Alice. Each row becomes
// one extra payslip line at calculate time. Editable only while run is draft.

export const payRunAdjustments = pgTable(
  'pay_run_adjustments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    payRunId: uuid('pay_run_id')
      .notNull()
      .references(() => payRuns.id, { onDelete: 'cascade' }),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    kind: text('kind').notNull(), // 'earning' | 'deduction' (CHECK enforced in SQL)
    amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
    note: text('note'),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    byRun: index('pay_run_adjustments_run_idx').on(t.payRunId),
    byRunEmp: index('pay_run_adjustments_employee_idx').on(t.payRunId, t.employeeId),
  }),
);

// ─── Recruitment / Interview management ─────────────────────────────────────
