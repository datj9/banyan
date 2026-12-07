# Spec 01: Multi-tenancy

Status: DRAFT rev 2 (addresses REVIEW-2026-12-06), awaiting review
Depends on: nothing
Blocks: Spec 02 Task 5, Spec 03
Estimate: 3 to 4 weeks

## Context

Today one deployment serves one company:

- 73 tables in `apps/api/src/db/schema/*.ts`, none has a tenant column. 5 are country reference data, so 68 become tenant-owned.
- `organization_settings` and `llm_provider_config` are single-row tables. `notification_settings` is NOT: it holds one row per notification key (`key` is its primary key).
- 86 services inject the shared `DB` provider (`apps/api/src/db/db.module.ts`, Drizzle over a node-postgres `Pool`, `PG_POOL_MAX` default 10) and query it directly, mostly in autocommit mode.
- At least 8 code paths catch a failed insert and carry on (for example `auth.service.ts` reinvite, `hr/employee-context.ts` ensureEmployee, `admin/employees-import.controller.ts`, the audit log services). They depend on autocommit: one failed statement must not abort the next.
- `PermissionsService` reads and seeds `role_route_permissions` in `onModuleInit()` and caches it in one process-wide `Map`.
- Unique constraints are global (`users.email`, `employees.email`, `job_grades.code`, ...). `employees.job_grade` has a foreign key to `job_grades(code)`.
- 15 files use `onConflictDoUpdate` / `onConflictDoNothing` with explicit targets.
- 7 cron jobs, a manual-trigger `CronController` (`/api/cron/*`) and 2 BullMQ queues (`offer-delivery`, `payslip-password`) run without company context.
- 4 SSE endpoints: `POST /api/cv/scan/stream`, `POST /api/receipts/scan/stream`, `POST /api/admin/candidates/:candidateId/files/:fileId/analyze/stream`, `POST /api/feature-guide/chat`.
- Object storage: `S3ClientService` exposes a raw `S3Client`, and 5 more files create their own `new S3Client()`.
- Several integrations fall back to process-wide env secrets: `LLM_API_KEY`, `GOOGLE_SERVICE_ACCOUNT_KEY_PATH`, `GOOGLE_SHEETS_ID` / `GOOGLE_SHEETS_ACCESS_TOKEN`, `HR_MANAGER_EMAIL`, `NEXT_PUBLIC_APP_URL`.
- The web app calls same-origin `/api` (`apps/web/src/lib/api.ts`). `main.ts` sets `trust proxy: 1` and a static `WEB_ORIGIN` CORS list; `apps/web/nginx.conf` does not overwrite `X-Forwarded-Host`; `apps/web/vite.config.ts` proxies with `changeOrigin: true`.
- Postgres 16 everywhere (`compose.*.yml`, `apps/api/test/postgres-container.ts`).

## Design decisions (review these first)

| # | Decision | Default in this spec | Alternative |
|---|---|---|---|
| D1 | Isolation model | One shared database, `tenant_id` on every tenant-owned table, enforced by Postgres row-level security (RLS) | Schema per tenant |
| D2 | How queries get the tenant | **Per statement.** The tenant lives in `AsyncLocalStorage`. A `TenantPool` wraps every autocommit query in `BEGIN; set_config('app.tenant_id', id, true); <query>; COMMIT`, and injects the same `set_config` right after every explicit `BEGIN`. Transaction boundaries stay exactly as they are today | One transaction per HTTP request (rejected: breaks the 8 catch-and-continue paths with `25P02`, runs BullMQ jobs before commit, holds a pooled connection through 10 to 180 s LLM/OCR calls) |
| D3 | Filling `tenant_id` on insert | Column default `NULLIF(current_setting('app.tenant_id', true), '')::uuid` | Add `tenantId` to every insert |
| D4 | Tenant resolution | Before login: subdomain of the `Host` header. After login: JWT `tid` claim, which must match | Path prefix `/t/acme/...` |
| D5 | Same person in two companies | Two separate `users` rows; email unique per tenant | One identity with memberships |
| D6 | Self-hosting | `TENANCY_MODE=single` (default): one tenant `default`, `Host` ignored, one `DATABASE_URL` is enough | Always multi |
| D7 | Country reference data | Global tables, read by all tenants. Writable by admins only in single mode; in multi mode only by the platform operator | Copy per tenant |
| D8 | Cross-tenant foreign keys | Every FK between two tenant-owned tables becomes composite `(tenant_id, col) -> parent(tenant_id, id)`, so a row can never point into another tenant and FK errors cannot be used to probe other tenants' ids | Single-column FKs (RLS does not apply to FK checks) |
| D9 | Encryption keys | Unchanged (shared OpenBao Transit keys). Per-tenant keys are a follow-up spec | Per-tenant keys now |

Cost of D2: each autocommit query becomes 4 round trips instead of 1. On the same network that adds well under 1 ms per query. Task 4 measures it.

## Table classification

**Global tables** (no `tenant_id`, no RLS): `countries`, `exchange_rates`, `tax_brackets`, `payroll_constants`, `country_payroll_attributes`, plus the new `tenants`. Spec 03 adds `tenant_subscriptions`, `stripe_webhook_events`, `signup_requests` as platform tables (the app role has no grant on them at all).

**Tenant-owned tables**: the other 68 tables in `apps/api/src/db/schema/*.ts`. These stay tenant-owned even though they look like reference data, because each company configures them: `payroll_components`, `payroll_settings`, `public_holidays`, `per_diem_rates`, `leave_policies`, `claim_categories`, `job_grades`, `cost_centers`, `round_type_templates`, `role_route_permissions`, `workflow_templates`.

## Error responses (applies to all tasks and to Specs 02 and 03)

All new coded errors are thrown as `StructuredHttpException` (`apps/api/src/common/errors/structured-http.exception.ts`), so the body is always `{ statusCode, error, message, code, field?, params? }`. Task 4 adds these prefixes to `DOMAIN_PREFIXES`: `TENANT_`, `TOKEN_`, `OAUTH_`, `FEATURE_`, `PLAN_`, `BILLING_`, `SIGNUP_`, `STORAGE_`, `INTEGRATION_`. Extra fields such as `feature` or `limit` go in `params`.

---

### Task 1: `tenants` table, default tenant and provisioning

**Goal:** Create the tenant registry, give existing data an owner, and create complete new tenants.

**Files:**
- `apps/api/src/db/schema/tenancy.ts`: create.
- `apps/api/src/db/schema.ts`: modify; export it.
- `apps/api/src/db/migrations/0074_tenants.sql` and `meta/_journal.json`: create / modify.
- `apps/api/src/tenancy/tenancy.config.ts`: create.
- `apps/api/src/tenancy/tenant-seed.ts`: create; the default rows every tenant needs.
- `apps/api/src/tenancy/tenant-provisioning.service.ts`: create.
- `apps/api/src/seed.ts`: modify; run inside `runInTenant(DEFAULT_TENANT_ID)` and reuse `tenant-seed.ts`.
- `apps/api/scripts/tenant-create.ts` and `package.json` script `tenant:create`: create.

**Contracts:**
```ts
// tenancy.ts
export const tenantStatus = pgEnum('tenant_status',
  ['PENDING_VERIFICATION', 'ACTIVE', 'SUSPENDED', 'DELETED']);
export const tenants = pgTable('tenants', {
  id: uuid('id').primaryKey().defaultRandom(),
  slug: text('slug').notNull().unique(),            // ^[a-z][a-z0-9-]{1,30}[a-z0-9]$
  name: text('name').notNull(),
  status: tenantStatus('status').notNull().default('ACTIVE'),
  defaultCountryCode: text('default_country_code').notNull().references(() => countries.code),
  timezone: text('timezone').notNull().default('UTC'),   // IANA name, used by cron in a follow-up
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// tenancy.config.ts
export type TenancyMode = 'single' | 'multi';
export function getTenancyMode(): TenancyMode;     // env TENANCY_MODE, default 'single'; other values throw at boot
export const DEFAULT_TENANT_ID = '00000000-0000-0000-0000-000000000001';
export function tenantBaseUrl(slug: string): string;
// single: env APP_URL (falls back to the old NEXT_PUBLIC_APP_URL). multi: `https://${slug}.${TENANT_BASE_DOMAIN}`

// tenant-seed.ts
export async function seedTenantDefaults(tx: Db, countryCode: string): Promise<void>;
// Inserts, for the tenant in the current context: role_route_permissions (DEFAULT_ROLE_ROUTES),
// job_grades (the 0008 baseline codes), payroll_components + payroll_settings for countryCode
// (from payroll/seed/payroll.<cc>.ts), per_diem_rates, one cost center "General",
// leave_policies, claim_categories, public_holidays for countryCode, baseline workflow_templates.

// tenant-provisioning.service.ts
export interface ProvisionTenantInput {
  slug: string; name: string; defaultCountryCode: string;
  status?: 'PENDING_VERIFICATION' | 'ACTIVE';           // default ACTIVE
  admin: { email: string; fullName: string; passwordHash: string };  // caller hashes
}
export interface ProvisionedTenant { tenantId: string; adminUserId: string }
provision(input: ProvisionTenantInput): Promise<ProvisionedTenant>;
purge(tenantId: string): Promise<void>;     // deletes every tenant-owned row in FK order, then the tenants row
// Errors (StructuredHttpException): 409 TENANT_SLUG_TAKEN, 400 TENANT_SLUG_INVALID, 400 TENANT_UNKNOWN_COUNTRY
```
Reserved slugs: `www`, `api`, `app`, `admin`, `default`, `static`, `mail`, `billing`, `status`, `signup`, `auth`.

`provision` inserts the `tenants` row through `PLATFORM_DB`, then runs `seedTenantDefaults`, the `organization_settings` row and the `system_admin` user inside `runInTenant(newId)` + one `db.transaction`. If the tenant-side transaction fails, it deletes the `tenants` row.

`purge` is for Spec 03's expired signups and for offboarding. It uses `PLATFORM_DB` and deletes children before parents, in the order computed from `pg_constraint` at boot (a topological sort over tenant-owned tables).

Migration 0074 inserts `(DEFAULT_TENANT_ID, 'default', COALESCE((SELECT company_name FROM organization_settings LIMIT 1), 'Default company'), 'ACTIVE', COALESCE((SELECT country_code FROM employees GROUP BY country_code ORDER BY count(*) DESC LIMIT 1), 'ID'))`.

**Behavior & edge cases:**
- `provision({slug:'acme', ...})` -> tenant, settings row, admin user and all defaults exist; a non-admin HR user created afterwards can open their routes (permissions seeded).
- Slug `Acme`, `a` or `acme-` -> 400 `TENANT_SLUG_INVALID`. Used or reserved -> 409 `TENANT_SLUG_TAKEN`.
- Seed step fails -> no tenant-owned rows and no `tenants` row remain.
- `TENANCY_MODE=foo` -> boot fails with `Invalid TENANCY_MODE "foo"`.
- `purge(id)` on a tenant with data in 30 tables -> 0 rows left for that tenant, other tenants untouched.

**Worked example:**
```
$ pnpm --filter @hr/api tenant:create --slug acme --name "Acme Ltd" --country VN \
    --admin-email owner@acme.example.com --admin-name "Lan Pham"
Password for owner@acme.example.com: ********
Created tenant acme (id 7f3c...e21) with admin user 9a1b...44d
```
Afterwards: `tenants` has 2 rows; `role_route_permissions WHERE tenant_id = '7f3c...e21'` has one row per entry of `DEFAULT_ROLE_ROUTES`; `job_grades` for acme has the baseline codes; `payroll_components` for acme has the VN components.

**Acceptance:**
- `provision creates tenant, settings, admin and all default seeds`
- `provisioned tenant hr user can open a default hr route`
- `provision rejects reserved slug "admin" with 409 TENANT_SLUG_TAKEN`
- `provision leaves nothing behind when seeding fails`
- `purge removes every row of one tenant and nothing else`
- `migration 0074 creates the default tenant with the most common employee country`

**Out of scope:** HTTP signup (Spec 03).

---

### Task 2: `tenant_id` columns, per-tenant uniques, composite foreign keys

**Goal:** Every tenant-owned row records its tenant, uniqueness is per tenant, and no row can reference another tenant's row.

**Files:**
- `apps/api/src/db/schema/tenant-column.ts`: create.
- `apps/api/src/db/schema/*.ts`: modify; column, uniques, composite FKs.
- `apps/api/src/tenancy/table-classification.ts`: create.
- `apps/api/scripts/gen-tenant-fk-migration.ts`: create; generates the composite-FK SQL from `pg_constraint` (run once, output committed).
- `apps/api/src/db/migrations/0075_tenant_columns.sql`, `0076_tenant_composite_fks.sql`, `meta/_journal.json`.
- `onConflict` targets, add `tenantId`: `seed.ts`, `llm/llm-budget.service.ts`, `admin/employee-leave-overrides.controller.ts`, `admin/payroll-profiles.controller.ts`, `admin/become-employee.controller.ts`, `permissions/permissions.service.ts`, `google-calendar/google-calendar-sync.service.ts`, `hr/leave-accrual-sync.service.ts`, `hr/holidays/seed-public-holidays.ts`, `payroll/seed/payroll.id.ts`, `payroll/seed/payroll.vn.ts`, `payroll/exports/exports.controller.ts`, `notifications/notification-gate.service.ts`, `payroll/payroll.runner.ts`. (`hr/exchange-rate.service.ts` targets a global table: unchanged.)

**Contracts:**
```ts
// tenant-column.ts
export const tenantId = () =>
  uuid('tenant_id').notNull()
    .references(() => tenants.id)          // NO ACTION; purge() deletes in order
    .default(sql`NULLIF(current_setting('app.tenant_id', true), '')::uuid`);

// table-classification.ts
export const GLOBAL_TABLES: ReadonlySet<string>;     // the 6 global tables
export const PLATFORM_TABLES: ReadonlySet<string>;   // calendar_channel_directory (Task 6); Spec 03 adds its 3 tables
```
Drizzle needs the `tenantId` key in `.values()` for an `onConflict` target that names it. Each listed site passes `tenantId: getTenantContext().tenantId` explicitly.

Migration 0075, for each tenant-owned table `T`:
1. `ADD COLUMN tenant_id uuid`; `UPDATE T SET tenant_id = DEFAULT_TENANT_ID`; `SET NOT NULL`; `SET DEFAULT NULLIF(current_setting('app.tenant_id', true), '')::uuid`; FK to `tenants(id)`.
2. `CREATE INDEX T_tenant_id_idx ON T (tenant_id)`.
3. `ALTER TABLE T ADD CONSTRAINT T_tenant_id_id_key UNIQUE (tenant_id, id)` (tables with an `id` primary key).

Uniques that become per tenant. Order matters for `job_grades`: drop `employees_job_grade_fk` first, swap the unique, then recreate the FK as `(tenant_id, job_grade) REFERENCES job_grades (tenant_id, code) ON UPDATE CASCADE`.

| Table | Old | New |
|---|---|---|
| `users` | `(email)`, `(google_id)` | `(tenant_id, email)`, `(tenant_id, google_id)` |
| `employees` | `(email)`, `(employee_code)` | `(tenant_id, email)`, `(tenant_id, employee_code)` |
| `candidates` | `(email)` | `(tenant_id, email)` |
| `cost_centers` | `(name)` | `(tenant_id, name)` |
| `claim_categories`, `job_grades` | `(code)` | `(tenant_id, code)` |
| `per_diem_rates` | `(kind)` | `(tenant_id, kind)` |
| `payroll_components` | `(country_code, code)` | `(tenant_id, country_code, code)` |
| `payroll_settings` | `(country_code, key)` | `(tenant_id, country_code, key)` |
| `pay_runs` | `(country_code, period)` | `(tenant_id, country_code, period)` |
| `public_holidays` | `(country_code, date)` | `(tenant_id, country_code, date)` |
| `leave_policies` | both partial uniques | `tenant_id` first, same predicates |
| `role_route_permissions` | `(role, route_key)` | `(tenant_id, role, route_key)` |
| `email_recipient_filter` | `(pattern, list_type)` | `(tenant_id, pattern, list_type)` |
| `round_type_templates` | active-name partial unique | `tenant_id` added |
| `calendar_push_channels` | `(calendar_id) WHERE active` | `(tenant_id, calendar_id) WHERE active` |
| `calendar_sync_mappings` | `(google_event_id, calendar_id)` | `(tenant_id, google_event_id, calendar_id)` |
| `notification_settings` | PK `(key)` | PK `(tenant_id, key)` |
| `organization_settings`, `llm_provider_config` | single row by convention | `UNIQUE (tenant_id)` |

Uniques on child keys that already imply the tenant (`payslips (pay_run_id, employee_id)`, `leave_balances (employee_id, ...)`) stay.

Migration 0076 (generated): for every FK whose both sides are tenant-owned, drop it and recreate it as `FOREIGN KEY (tenant_id, <col>) REFERENCES <parent> (tenant_id, id)` with the same `ON UPDATE`. `ON DELETE CASCADE` and `NO ACTION` stay. `ON DELETE SET NULL` becomes `ON DELETE SET NULL (<col>)` (Postgres 15+), so `tenant_id` is never nulled. FKs to global tables (`country_code -> countries`) stay single-column.

**Behavior & edge cases:**
- Insert in tenant T1's context -> `tenant_id = T1` without the code passing it.
- Insert with no tenant set, or on a pooled connection whose last transaction set it (Postgres then reads `''`) -> `null value in column "tenant_id"`. Never `invalid input syntax for type uuid`.
- Two tenants each create employee `a@x.com` -> both succeed. Same tenant twice -> unique violation.
- Tenant A sets `employees.cost_center_id` to a cost center id of tenant B -> FK violation (`23503`), same error as a random id, so B's ids cannot be confirmed.
- Two tenants each toggle notification key `leave.approved` -> both rows exist.
- Migration on an empty database -> succeeds.

**Worked example:**
```sql
BEGIN; SELECT set_config('app.tenant_id', '7f3c0000-0000-0000-0000-000000000e21', true);
INSERT INTO cost_centers (name) VALUES ('Engineering') RETURNING tenant_id;   -- 7f3c...e21
COMMIT;
SELECT current_setting('app.tenant_id', true);   -- '' on this same connection
INSERT INTO cost_centers (name) VALUES ('Ops');  -- ERROR: null value in column "tenant_id"
```

**Acceptance:**
- `every table not in GLOBAL_TABLES or PLATFORM_TABLES has a NOT NULL tenant_id` (from `information_schema.columns`)
- `insert after a finished tenant transaction on the same connection fails with not-null, not 22P02`
- `two tenants can each own employee email a@x.com`
- `every FK between tenant-owned tables includes tenant_id` (from `pg_constraint`)
- `pointing a row at another tenant's parent fails with 23503`
- `two tenants can set the same notification key`
- `notification gate upsert works per tenant`

**Out of scope:** RLS (Task 3), setting the tenant from app code (Task 4).

---

### Task 3: Row-level security and database roles

**Goal:** The database refuses to return or change another tenant's rows, even if app code has a bug.

**Files:**
- `apps/api/src/db/migrations/0077_tenant_rls.sql`, `meta/_journal.json`.
- `infra/postgres/roles.sql`: create.
- `.env.example`, `compose.dev.yml`, `compose.prod.yml`: modify; `DATABASE_URL` (app role), `DATABASE_OWNER_URL` (owner role), `TENANCY_MODE`, `TENANT_BASE_DOMAIN`, `APP_URL`.
- `apps/api/drizzle.config.ts`, `apps/api/src/db/migrate.ts`: modify; use `DATABASE_OWNER_URL ?? DATABASE_URL`.
- `apps/api/src/db/platform-db.module.ts`: create; `PLATFORM_DB` (Drizzle over a plain `Pool` on `DATABASE_OWNER_URL ?? DATABASE_URL`).
- `apps/api/src/tenancy/db-role-check.ts`: create; boot check.
- `apps/api/src/platform/global-reference.writer.ts`, `apps/api/src/platform/exchange-rate.writer.ts`: create; the only writers of global tables.
- `admin/payroll-countries.controller.ts`, `admin/payroll-brackets.controller.ts`, `admin/payroll-constants.controller.ts`, `hr/admin-exchange-rates.controller.ts`, `hr/reimbursement.controller.ts`, `hr/exchange-rate.service.ts`, `hr/exchange-rate-auto-fetch.service.ts`: modify; writes go through the writers.
- `eslint.config.mjs`: modify; `PLATFORM_DB` import allowed only in `src/platform/**`, `src/tenancy/**`, `src/ee/billing/**`.
- `apps/api/test/postgres-container.ts`: modify; create both roles, run migrations as owner, run tests as `banyan_app`.
- `apps/api/src/tenancy/rls-conformance.integration.test.ts`: create.

**Contracts:**
```sql
-- roles.sql (run once by the operator; the owner role owns all tables and runs migrations)
CREATE ROLE banyan_app LOGIN PASSWORD :'app_password' NOSUPERUSER NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO banyan_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO banyan_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO banyan_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO banyan_app;
REVOKE INSERT, UPDATE, DELETE ON countries, exchange_rates, tax_brackets,
  payroll_constants, country_payroll_attributes, tenants FROM banyan_app;

-- Default privileges grant every NEW table to banyan_app, so each migration that creates a
-- platform table (calendar_channel_directory here, Spec 03's tables) must end with:
--   REVOKE ALL ON <platform_table> FROM banyan_app;

-- 0077, for each tenant-owned table T (ENABLE only, no FORCE: the owner role keeps
-- cross-tenant access for migrations and PLATFORM_DB without needing BYPASSRLS)
ALTER TABLE T ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON T
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
```
```ts
// db-role-check.ts, run at boot in multi mode
// Fails boot unless the DATABASE_URL role: is not superuser, has rolbypassrls = false,
// and owns none of the tenant-owned tables. Also fails if DATABASE_OWNER_URL is unset.
// Single mode: logs a warning if the app role can bypass RLS, does not fail.

// global-reference.writer.ts
export class GlobalReferenceWriter {   // uses PLATFORM_DB
  // every method first calls assertGlobalWritesAllowed():
  // single mode -> allowed; multi mode -> 403 TENANT_GLOBAL_READONLY
}
// exchange-rate.writer.ts: upserts exchange_rates. Allowed in both modes, because rates
// are not tenant data; called by the auto-fetch cron and the on-demand fetch in reimbursement.
```

**Behavior & edge cases:**
- App role in tenant T1 runs `SELECT * FROM employees` -> T1 rows only.
- No tenant set (or `''` after reuse) -> 0 rows, no error.
- `UPDATE employees SET tenant_id = T2` in T1 -> `new row violates row-level security policy`.
- Multi mode: tenant admin `PUT /api/admin/payroll-countries/VN` -> 403 `TENANT_GLOBAL_READONLY`. Single mode -> works as today.
- Self-hosted with only `DATABASE_URL` -> everything works; RLS is bypassed only if that role owns the tables, which single mode tolerates.
- A new tenant-owned table without RLS -> conformance test fails.

**Worked example:**
```
tenant A = 1111..., tenant B = 2222...; employees: (e1, A), (e2, B)
as banyan_app: BEGIN; SELECT set_config('app.tenant_id','1111...',true);
SELECT id FROM employees;                            -> [e1]
UPDATE employees SET full_name='x' WHERE id='e2';    -> UPDATE 0
COMMIT;
as owner (PLATFORM_DB): SELECT count(*) FROM employees;  -> 2
```

**Acceptance:**
- `every tenant-owned table has RLS enabled and a tenant_isolation policy`
- `app role sees only the current tenant's rows`
- `app role sees zero rows when the setting is unset or empty`
- `app role cannot move a row to another tenant`
- `app role cannot write global tables`
- `app role has no privilege on any PLATFORM_TABLES entry`
- `owner role reads across tenants and can run migrations`
- `multi mode boot fails when DATABASE_URL role owns tenant tables`
- `global reference write returns 403 TENANT_GLOBAL_READONLY in multi mode`

**Out of scope:** the app code that sets the tenant (Task 4).

---

### Task 4: Tenant context, `TenantPool`, request entry

**Goal:** Every database statement runs bound to exactly one tenant, without changing the 86 services or their transaction behavior.

**Files:**
- `apps/api/src/tenancy/tenant-context.ts`: create.
- `apps/api/src/tenancy/tenant-pool.ts`: create.
- `apps/api/src/tenancy/tenant-resolver.middleware.ts`: create.
- `apps/api/src/tenancy/tenant-directory.service.ts`: create; slug and id lookups through `PLATFORM_DB`.
- `apps/api/src/tenancy/tenancy.module.ts`: create; applies the middleware to all routes.
- `apps/api/src/db/db.module.ts`: modify; `PG_POOL` becomes a `TenantPool`; `PG_POOL_MAX` default 20.
- `apps/api/src/permissions/permissions.service.ts`: modify; no DB work in `onModuleInit`, cache keyed by tenant.
- `apps/api/src/common/errors/structured-http.exception.ts`: modify; new prefixes (see Error responses).
- `apps/api/src/main.ts`: modify; dynamic CORS; `trust proxy` stays but tenant resolution does not use `req.hostname`.
- `apps/web/nginx.conf`: modify; `proxy_set_header Host $host; proxy_set_header X-Forwarded-Host $host;`.
- `apps/web/vite.config.ts`: modify; `/api` proxy `changeOrigin: false`.
- `apps/api/src/app.module.ts`: modify; import `TenancyModule`; `nestjs-pino` `customProps` adds `tenantId`.

**Contracts:**
```ts
// tenant-context.ts
export interface TenantContext { tenantId: string; slug: string }
export function getTenantContext(): TenantContext;          // throws MissingTenantContextError
export function findTenantContext(): TenantContext | undefined;
export function runInTenant<T>(ctx: TenantContext, work: () => Promise<T>): Promise<T>;
// AsyncLocalStorage.run only. Opens no connection and no transaction.

// tenant-pool.ts
export class TenantPool extends Pool {
  // query(config, values?): no context -> reject MissingTenantContextError (no connection taken).
  //   Otherwise: client = await this.connect(); BEGIN; SELECT set_config('app.tenant_id', $1, true);
  //   run the original query; COMMIT; release. On error: ROLLBACK, release, rethrow the original error.
  //   Accepts every form pg accepts (string, QueryConfig with name/rowMode/types).
  // connect(): returns a client whose query() watches for a statement matching /^\s*begin\b/i.
  //   Right after it succeeds, it runs set_config with the context's tenant. The tenant is read
  //   once, at BEGIN. A BEGIN with no context rejects MissingTenantContextError and releases.
}
```
Drizzle 0.45 `NodePgSession.transaction` checks `client instanceof Pool`, calls `pool.connect()`, then sends `begin`. `TenantPool extends Pool` keeps that path, so `db.transaction(...)` gets one real transaction with the tenant set once, and nested `tx.transaction` stays a savepoint. Because each autocommit statement still commits on its own, catch-and-continue code, BullMQ enqueues and slow LLM/OCR calls behave exactly as today, and no connection is held between statements.

```ts
// tenant-resolver.middleware.ts (Nest middleware: runs before guards, interceptors, pipes)
// 1. single mode: ctx = { DEFAULT_TENANT_ID, 'default' }.
// 2. multi mode: host = req.headers.host, port stripped, lower-cased.
//    host == TENANT_BASE_DOMAIN or not ending in "." + TENANT_BASE_DOMAIN -> no tenant.
//    label = host minus the suffix; must be one label matching the slug regex, else no tenant.
// 3. Routes that never take a tenant from Host (they set one themselves or need none):
//    /api/health, /api/public/*, /api/auth/google/callback, /api/google-calendar/webhook, /api/cron/*.
// 4. Otherwise no tenant or unknown slug -> 404 TENANT_NOT_FOUND.
// 5. Status check, then runInTenant(ctx, next) so guards and handlers all see the context.

// tenant-directory.service.ts
findBySlug(slug: string): Promise<TenantRecord | null>;
findById(id: string): Promise<TenantRecord | null>;
// ACTIVE records cached 10 s per process. Other statuses are never cached.
invalidate(idOrSlug: string): void;
```

| Case | Status | `code` |
|---|---|---|
| No tenant label, or unknown slug | 404 | `TENANT_NOT_FOUND` |
| Tenant `DELETED` | 404 | `TENANT_NOT_FOUND` |
| Tenant `SUSPENDED` | 403 | `TENANT_SUSPENDED` |
| Tenant `PENDING_VERIFICATION` | 403 | `TENANT_PENDING_VERIFICATION` |
| JWT `tid` differs from the resolved tenant (Task 5) | 401 | `TENANT_MISMATCH` |

`PermissionsService`: remove `onModuleInit` (seeding moves to `seedTenantDefaults`). Cache becomes `Map<tenantId, { routes: Map<AppRole, Set<string>>, loadedAt }>`, loaded lazily on first use per tenant, TTL 60 s, and dropped for that tenant on every permissions write. `getRoutesForRole` becomes `async`; `route-permission.guard.ts` awaits it.

Dynamic CORS: allow `APP_URL`'s origin in single mode. In multi mode allow `https://{slug}.{TENANT_BASE_DOMAIN}` for any slug matching the regex, plus the apex. Credentials stay enabled.

Pool sizing: `PG_POOL_MAX` default 20. Postgres `idle_in_transaction_session_timeout = '30s'` in `compose.*.yml` as a safety net.

**Behavior & edge cases:**
- `GET https://acme.banyan.app/api/admin/employees` with a valid acme JWT -> 200, only acme employees. `JwtStrategy.validate` queries `users` inside the middleware's context, so it works.
- Request with `Host: acme.banyan.app` and a forged `X-Forwarded-Host: globex.banyan.app` -> resolves acme (Host is used; nginx overwrites X-Forwarded-Host anyway).
- `Host: a.b.banyan.app` -> 404 `TENANT_NOT_FOUND`.
- Bulk import inserts 50 rows where row 7 violates a unique -> rows 1-6 and 8-50 are stored, the report says row 7 failed. Same as today.
- An offer is released and its BullMQ job runs immediately -> the job sees the committed offer row.
- A CV scan streams for 90 s -> no connection is held between its DB statements.
- `this.db.select()` in a constructor or `onModuleInit` -> `MissingTenantContextError` at boot. The test suite boots the app to catch this.
- Tenant suspended -> its next request returns 403 right away (non-ACTIVE records are never cached, and suspending calls `invalidate`); a re-activated tenant works within 10 s.

**Worked example:**
```
Request: GET /api/admin/org-settings, Host: acme.banyan.app, Authorization: Bearer <tid=7f3c...e21>
1. middleware: label "acme" -> tenant 7f3c...e21 ACTIVE -> runInTenant
2. JwtAuthGuard / JwtStrategy: SELECT user (TenantPool: BEGIN; set_config; SELECT; COMMIT); tid matches
3. RoutePermissionGuard: permissions cache for 7f3c...e21 (loads on first use)
4. OrgSettingsService: SELECT * FROM organization_settings -> RLS returns acme's row
5. 200 {"companyName":"Acme Ltd", ...}; log line has "tenantId":"7f3c...e21"
```

**Acceptance:**
- `resolver maps acme.banyan.app to the acme tenant`
- `resolver ignores X-Forwarded-Host`
- `resolver returns 404 for multi-label hosts and unknown slugs`
- `resolver returns 403 TENANT_SUSPENDED and TENANT_PENDING_VERIFICATION`
- `TenantPool query outside a context rejects without taking a connection`
- `TenantPool sets the tenant inside db.transaction and nested savepoints`
- `failed autocommit insert does not abort the next statement in the same request`
- `permissions edit in tenant A does not change tenant B's routes`
- `app boots with an empty database in multi mode` (no DB access at module init)
- `single mode ignores Host and uses the default tenant`
- `p50 latency of the existing integration suite rises by less than 20%` (recorded, not a CI gate)

**Out of scope:** JWT changes (Task 5), background work (Task 6).

---

### Task 5: Tenant-aware authentication

**Goal:** Users sign in to one tenant, and their tokens only work there.

**Files:**
- `apps/api/src/auth/jwt.strategy.ts`, `auth.service.ts`, `auth.controller.ts`: modify.
- `apps/api/src/auth/google-oauth.controller.ts`, `google-oauth.service.ts`: modify.
- `apps/api/src/auth/step-up-token.ts`, `step-up-context.interceptor.ts`, `step-up.guard.ts`: modify.
- `apps/api/src/auth/oauth-state.ts`: create.
- `apps/api/src/db/schema/core.ts`, `apps/api/src/db/migrations/0078_oauth_login_codes.sql`, `meta/_journal.json`: tenant-owned table `oauth_login_codes (id, tenant_id, code_hash, user_id, expires_at, used_at)` with RLS.
- `apps/api/src/auth/tenant-auth.test.ts`: create.

**Contracts:**
```ts
interface JwtPayload { sub: string; email: string; role: AppRole; extraRoles?: AppRole[]; tid: string }
interface StepUpTokenPayload { /* existing fields */ tid: string }
```
- `POST /api/auth/login` body unchanged. The user lookup runs in the request's tenant context, so RLS limits it to that tenant.
- `JwtStrategy.validate`: missing `tid` -> 401 `TOKEN_UPGRADE_REQUIRED`; `tid != getTenantContext().tenantId` -> 401 `TENANT_MISMATCH`.
- Step-up tokens carry `tid`; `StepUpGuard` and `StepUpContextInterceptor` reject a mismatch with 401 `TENANT_MISMATCH`.
- `refresh_tokens` are tenant-owned, so a refresh token from tenant A finds no row on tenant B -> 401.
- `POST /api/auth/invite` (creates users directly) is unchanged apart from running in the tenant context.

Google OAuth in multi mode (Google redirects to one fixed URI on the apex):
```ts
// oauth-state.ts
interface OAuthState { slug: string; nonce: string; exp: number }   // exp = now + 600 s
// state = base64url(JSON) + "." + HMAC-SHA256(GOOGLE_OAUTH_STATE_SECRET)
// The start route GET /api/auth/google (on the tenant subdomain) also sets cookie hr_oauth_nonce=<nonce>;
// HttpOnly; Secure; SameSite=Lax; Domain=.{TENANT_BASE_DOMAIN}; Max-Age=600.
```
1. `GET https://acme.banyan.app/api/auth/google` (existing start route) -> 302 to Google with the signed state and the nonce cookie.
2. `GET https://banyan.app/api/auth/google/callback?code&state` (middleware skips Host resolution): verify HMAC, `exp`, and `nonce == cookie`. Load the tenant by slug through `TenantDirectoryService`, then `runInTenant`. Check `organization_settings.allowGoogleLogin`. Exchange the code with a new `OAuth2Client` per call (no shared `setCredentials`).
3. Store a one-time code (random 32 bytes, sha256 stored, 60 s TTL, tenant-owned table `oauth_login_codes`) and 302 to `https://acme.banyan.app/auth/google/finish?code=...`.
4. The web page posts `POST /api/auth/google/exchange { code }` on the subdomain -> sets `hr_rt` on the subdomain as today and returns the access token.

Single mode keeps today's flow plus the state check.

**Behavior & edge cases:**
- Same email in acme and globex with different passwords -> each subdomain accepts only its own.
- Login on acme with a globex-only email -> 401 `Invalid credentials` (same as a wrong password).
- acme token on globex -> 401 `TENANT_MISMATCH`. Old token without `tid` -> 401 `TOKEN_UPGRADE_REQUIRED`.
- Tampered, expired, or nonce-mismatched state -> 400 `OAUTH_STATE_INVALID`.
- Google login while `allowGoogleLogin = false` -> 403 `OAUTH_DISABLED`.
- Exchange code used twice or after 60 s -> 401 `OAUTH_CODE_INVALID`.

**Worked example:**
```
POST https://acme.banyan.app/api/auth/login {"email":"lan@acme.example.com","password":"..."}
-> 200 {"accessToken": <JWT {sub:"9a1b..", tid:"7f3c...e21", role:"system_admin"}>}
Same token on https://globex.banyan.app/api/auth/me -> 401 {"code":"TENANT_MISMATCH", ...}
```

**Acceptance:**
- `login issues a token whose tid is the resolved tenant`
- `login with an email from another tenant returns 401 Invalid credentials`
- `token without tid returns 401 TOKEN_UPGRADE_REQUIRED`
- `step-up token from tenant A is rejected on tenant B`
- `refresh token from tenant A is rejected on tenant B`
- `google callback rejects tampered, expired or nonce-mismatched state`
- `google callback honors allowGoogleLogin`
- `google exchange code works once and sets hr_rt on the tenant host`

**Out of scope:** SSO/SAML (Spec 02 paid feature), one identity across tenants (D5).

---

### Task 6: Background work, inbound webhooks, links in emails

**Goal:** Cron jobs, queue jobs and inbound webhooks each run inside the right tenant, and nothing they send crosses tenants.

**Files:**
- `apps/api/src/tenancy/for-each-tenant.ts`: create.
- `apps/api/src/cron/cron.scheduler.ts`, `cron/cron.controller.ts`, `workflow/workflow.cron.ts`, `google-calendar/google-calendar.cron.ts`: modify.
- `apps/api/src/cron/overdue-escalation.service.ts`: modify; drop `HR_MANAGER_EMAIL`.
- `apps/api/src/cron/approver-digest.service.ts`, `cron/finance-digest.service.ts`, `payroll/payslip-password.processor.ts`, `reports/pdf-bundle.service.ts`: modify; links via `tenantBaseUrl`.
- `apps/api/src/recruitment/offer-delivery.processor.ts`, `payroll/payslip-password.processor.ts` and their producers: modify.
- `apps/api/src/google-calendar/google-calendar-webhook.controller.ts`, `google-calendar-sync.service.ts`: modify.
- `apps/api/src/db/schema/tenancy.ts`: modify; add the platform table `calendar_channel_directory`.
- `apps/api/src/db/migrations/0079_tenant_background.sql`, `meta/_journal.json`: `calendar_channel_directory` (no grant to `banyan_app`) and `organization_settings.escalation_cc_email text NULL`.

**Contracts:**
```ts
export interface ForEachTenantResult { ok: string[]; failed: { tenantId: string; error: string }[] }
export function forEachTenant(jobName: string, work: (tenantId: string) => Promise<void>): Promise<ForEachTenantResult>;
// Loads ACTIVE tenants through TenantDirectoryService, runs work() inside runInTenant one tenant at a time.
// A failure is logged with { jobName, tenantId, error } and does not stop the others.

interface TenantJobData { tenantId: string }   // required on every queue payload
// Producers add tenantId from getTenantContext(). Processors wrap handling in runInTenant.
// Missing tenantId: multi mode -> fail permanently (UnrecoverableError); single mode -> DEFAULT_TENANT_ID.

// calendar_channel_directory (platform table, no app-role grant)
//   channel_id text PK, tenant_id uuid NOT NULL REFERENCES tenants(id)
// Written next to calendar_push_channels when a channel is created; deleted on stop.
```
- Cron: `approver-digest`, `finance-digest`, `overdue-escalation`, `leave-accrual-sync`, `calendar-channel-renewal` and the workflow cron use `forEachTenant`. `auto-fx-fetch` stays global and writes through `ExchangeRateWriter`.
- `CronController` (`/api/cron/*`, guarded by `CronAuthGuard`): skipped by the resolver; each trigger runs through `forEachTenant`, or only `?tenantId=` when given.
- `POST /api/google-calendar/webhook`: skipped by the resolver. Look up `X-Goog-Channel-ID` in `calendar_channel_directory` via `PLATFORM_DB`, then `runInTenant`. Unknown channel -> 200 and ignore (Google retries otherwise).
- Overdue escalation CC: a new nullable `organization_settings.escalation_cc_email` column (null -> no CC). `HR_MANAGER_EMAIL` is ignored in multi mode and still read in single mode.
- Every link builder calls `tenantBaseUrl(getTenantContext().slug)`.

**Behavior & edge cases:**
- 3 active tenants -> `approver-digest` runs 3 times, each with its own data and links.
- Tenant B throws -> A and C still run; B is listed in `failed`.
- `SUSPENDED`, `PENDING_VERIFICATION`, `DELETED` tenants are skipped.
- Old queued job without `tenantId` after deploy: multi -> failed and logged; single -> processed for the default tenant.
- Calendar webhook for acme's channel -> sync runs in acme.

**Worked example:**
```
tenants: acme (ACTIVE), globex (ACTIVE), initech (SUSPENDED)
forEachTenant('approver-digest', sendDigest)
-> sendDigest(acme), sendDigest(globex); emails link to https://acme.banyan.app/... and https://globex.banyan.app/...
-> { ok: ['acme-id','globex-id'], failed: [] }
```

**Acceptance:**
- `forEachTenant skips non-active tenants`
- `forEachTenant continues after one tenant fails and reports it`
- `manual cron trigger runs per tenant`
- `queue job without tenantId fails permanently in multi mode and uses the default tenant in single mode`
- `calendar webhook resolves the tenant from the channel id`
- `overdue escalation CC comes from the tenant's own setting`
- `digest links use the tenant subdomain`

**Out of scope:** spreading cron load; running cron at each tenant's local time (uses `tenants.timezone`, follow-up).

---

### Task 7: Tenant-scoped object storage

**Goal:** No code can read or write another tenant's files.

**Files:**
- `apps/api/src/common/s3-client.service.ts`: modify; the `S3Client` becomes private behind helper methods.
- `apps/api/src/common/file-download.controller.ts`, `hr/files.controller.ts`, `admin/candidate-files.controller.ts`, `admin/employees.controller.ts`, `reports/pdf-bundle.service.ts`: modify; delete their own `new S3Client()` and use the service.
- `apps/api/src/common/file-download-token.ts`: modify; token carries `tid`.
- `eslint.config.mjs`: modify; `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` imports allowed only in `common/s3-client.service.ts`.
- `apps/api/scripts/migrate-object-keys.ts`: create.

**Contracts:**
```ts
export function tenantKey(relativeKey: string): string;   // `t/${getTenantContext().tenantId}/${relativeKey}`
// leading "/", "..", or a key already starting with "t/" -> 400 STORAGE_KEY_INVALID

export class S3ClientService {
  put(relativeKey: string, body: Buffer | Readable, contentType: string): Promise<void>;
  get(relativeKey: string): Promise<Readable>;            // missing -> 404 STORAGE_NOT_FOUND
  delete(relativeKey: string): Promise<void>;
  presignGet(relativeKey: string, ttlSeconds: number): Promise<string>;
  presignPut(relativeKey: string, contentType: string, ttlSeconds: number): Promise<string>;
}
// FileDownloadToken payload gains tid; the download controller rejects tid != current tenant with 404.
```
Database columns keep relative keys; the prefix is added only at the storage call, so no data rewrite is needed.

`migrate-object-keys.ts` copies every object `X` to `t/00000000-0000-0000-0000-000000000001/X`, checks size and ETag, writes a CSV log, deletes nothing. `--delete-source` comes later after a manual check.

**Behavior & edge cases:**
- Upload in acme -> stored at `t/7f3c...e21/candidates/c1/f1-cv.pdf`.
- Download of a key that exists only for globex while in acme -> 404.
- Download token minted in acme, used on globex -> 404.
- `relativeKey = "../x"` -> 400 `STORAGE_KEY_INVALID`.
- Migration run twice -> second run skips objects already copied with the same ETag.

**Worked example:** `tenantKey('leave/lr9/a1-sick-note.pdf')` in acme -> `t/7f3c...e21/leave/lr9/a1-sick-note.pdf`.

**Acceptance:**
- `tenantKey prefixes the current tenant id`
- `tenantKey rejects ".." and absolute keys`
- `lint fails on a direct @aws-sdk/client-s3 import outside the service`
- `download token from another tenant returns 404`
- `migrate-object-keys is idempotent`

**Out of scope:** a bucket per tenant.

---

### Task 8: Integration secrets in multi mode

**Goal:** No tenant can use, see or exfiltrate a platform-wide secret.

**Files:**
- `apps/api/src/llm/llm-config.service.ts`, `llm/llm-model-catalog.service.ts`, `llm/llm-config.controller.ts`, `admin/employees-import.service.ts`: modify.
- `apps/api/src/common/outbound-url.ts`: create; SSRF check.
- `apps/api/src/reports/reports.controller.ts`, `reports/sheets-export.service.ts`: modify.
- `apps/api/src/google-calendar/google-calendar.service.ts`: modify.

**Contracts:**
```ts
// outbound-url.ts
export async function assertPublicHttpsUrl(url: string): Promise<void>;
// https only; resolves DNS; rejects loopback, private (RFC 1918, fc00::/7), link-local, metadata
// (169.254.169.254) addresses -> 400 INTEGRATION_URL_FORBIDDEN
```
Rules in multi mode:
- `LlmConfigService`: no fallback to `process.env.LLM_API_KEY`. A tenant without its own key has no LLM (AI routes return 409 `INTEGRATION_NOT_CONFIGURED`). The platform key is used only by platform code paths, never sent to a tenant-supplied `baseUrl`.
- `LlmModelCatalogService` probing a custom `baseUrl`: needs an explicit `apiKey` in the request or the tenant's stored key, and calls `assertPublicHttpsUrl` first.
- Admin view shows the last 4 characters only of the tenant's own key.
- `employees-import.service.ts mapColumns`: uses the tenant's LLM config, not `process.env.LLM_API_KEY`.
- Google Sheets export: the request must supply the sheet id and token; env fallbacks are ignored.
- Google Calendar sync: `GOOGLE_SERVICE_ACCOUNT_KEY_PATH` is ignored; calendar sync stays off for every tenant until a follow-up spec adds per-tenant encrypted credentials.

Single mode keeps all env fallbacks.

**Behavior & edge cases:**
- Multi mode, tenant admin sets `baseUrl = https://attacker.example.com` without a key and asks for the model list -> 409 `INTEGRATION_NOT_CONFIGURED`; nothing is sent.
- `baseUrl = http://10.0.0.5` or `https://169.254.169.254` -> 400 `INTEGRATION_URL_FORBIDDEN`.
- Sheets export without a sheet id in multi mode -> 409 `INTEGRATION_NOT_CONFIGURED`.

**Worked example:** multi mode, `LLM_API_KEY=sk-platform` set, acme has no LLM config. Asking for the model list with `{"baseUrl":"https://attacker.example.com"}` -> 409 `INTEGRATION_NOT_CONFIGURED`; the attacker host receives no request.

**Acceptance:**
- `multi mode never falls back to LLM_API_KEY`
- `model probe never forwards the platform key`
- `outbound url check blocks private and metadata addresses`
- `sheets export ignores env fallbacks in multi mode`
- `calendar sync ignores the global service account in multi mode`

**Out of scope:** per-tenant Google credentials (follow-up spec).

---

### Task 9: Cross-tenant isolation test suite

**Goal:** A regression net proving list and detail endpoints do not leak between tenants.

**Files:**
- `apps/api/test/tenancy/fixture-builder.ts`: create.
- `apps/api/test/tenancy/route-manifest.ts`: create.
- `apps/api/test/tenancy/isolation.integration.test.ts`: create.

**Contracts:**
```ts
// fixture-builder.ts: seeds tenants A and B through the existing services (so encryption and
// defaults are real) with: 2 employees, 1 leave request, 1 reimbursement, 1 travel request,
// 1 candidate with a file, 1 pay run with payslips, 1 notification. Returns the ids per tenant.
export async function buildTwoTenantFixture(app: INestApplication): Promise<{ a: TenantIds; b: TenantIds }>;

// route-manifest.ts
export interface IsolationRoute { method: 'GET'; path: string; params?: (ids: TenantIds) => Record<string, string> }
export const ISOLATION_ROUTES: IsolationRoute[];
export const ISOLATION_SKIP: Record<string, string>;   // route -> reason, reason must be non-empty
```
The test reads every `GET` route from the Nest router. Each route must be in `ISOLATION_ROUTES` or `ISOLATION_SKIP`, otherwise the test fails, so new routes cannot slip through. For each manifest route: call as A's `system_admin`, assert no B id appears in the JSON. For routes with `params`, call with B's ids and assert 404.

**Behavior & edge cases:**
- New GET route added without a manifest entry -> test fails with the route path.
- Skip entry with an empty reason -> test fails.

**Worked example:** `GET /api/admin/employees` as acme admin returns `[{id:"e-acme-1"},{id:"e-acme-2"}]`; the test asserts the string `e-globex-1` is absent. `GET /api/admin/employees/e-globex-1` as acme admin -> 404.

**Acceptance:**
- `every GET route is in the manifest or the skip list`
- `no manifest route returns an id of the other tenant`
- `detail routes return 404 for the other tenant's ids`

**Out of scope:** write-route fuzzing, load testing.

---

## Frontend impact

- No tenant parameter: same-origin `/api` already carries the subdomain's `Host`.
- `apps/web/src/screens/auth/google-finish.tsx` (route `/auth/google/finish`): posts the one-time code (Task 5).
- Dev: open `http://acme.localhost:5173` (browsers resolve `*.localhost` to 127.0.0.1), `TENANT_BASE_DOMAIN=localhost`, and Vite's proxy keeps `Host` (Task 4).

## Rollout

1. Tasks 1 to 3 together (schema, FKs, RLS) in `TENANCY_MODE=single`. Self-hosted installs keep working.
2. Task 4, then 5. Every existing test must pass in single mode after each.
3. Tasks 6 to 9, then switch the cloud deployment to `TENANCY_MODE=multi`.

## Open questions

- Q1: `public_holidays` global (national holidays) plus a tenant table for company holidays? This spec keeps it tenant-owned and seeded.
- Q2: Cloud base domain (`banyan.app`? `banyanhr.com`?). Needed for `TENANT_BASE_DOMAIN`, wildcard TLS and the OAuth callback.
- Q3: Custom domains per tenant (`hr.acme.com`)? Not in this spec.
