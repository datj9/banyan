# Spec 03: Plans, billing and self-serve signup (cloud only)

Status: DRAFT rev 2 (addresses REVIEW-2026-12-06), awaiting review
Depends on: Spec 01 (tenants, `TenantPool`, `PLATFORM_DB`, `forEachTenant`, `provision`, error prefixes), Spec 02 (`EntitlementService`, `ENTITLEMENT_SOURCE`, 402 errors, boot matrix)
Estimate: 1.5 weeks

## Context

- Active only when `DEPLOYMENT_MODE=cloud`, `TENANCY_MODE=multi` and `BILLING_ENABLED=true` (Spec 02 boot matrix). Self-hosted installs never load this code.
- Email goes through `apps/api/src/cron/email.service.ts`. Its `send()` runs every recipient through `EmailRecipientFilterService` (`notifications/email-filter.service.ts`), which reads a tenant table and fails closed. Outside a tenant context, every email would be dropped.
- `@nestjs/throttler` is global (`ThrottlerGuard` as `APP_GUARD`) with in-memory storage. BullMQ already has a Redis connection.
- Employees become active in 5 places: `auth/auth.service.ts` (invite inserts an employee), `admin/become-employee.controller.ts` (draft insert and `POST :id/activate`), `admin/employees-import.controller.ts` (`POST commit`, per row), `hr/employee-context.ts` (`ensureEmployee`), and `admin/employees.controller.ts` (`PATCH :id` when it sets `active` back to true, if it does; the implementer confirms).
- The web app always calls `/api/auth/refresh` on load (`providers/auth.tsx`). On the apex domain there is no tenant, so that call would 404.

## Design decisions (review these first)

| # | Decision | Default in this spec | Alternative |
|---|---|---|---|
| D1 | Payment provider | Stripe (Checkout, Customer Portal, webhooks as source of truth) | Paddle / Lemon Squeezy as merchant of record |
| D2 | Price unit | Per active employee per month = subscription quantity | Flat per tier |
| D3 | Plan catalog | In code (`plans.ts`), Stripe price ids from env | `plans` table |
| D4 | Billing code location | `apps/api/src/ee/billing/`, web `apps/web/src/ee/billing/` | Core or private repo |
| D5 | Failed payment | 7-day grace from the FIRST failure, then Free limits; nothing deleted | Suspend tenant |
| D6 | Signup | Nothing is provisioned until the email link is clicked. The request waits in `signup_requests` for 24 h | Create a pending tenant at once (rejected: slug squatting, DB bloat, purge needed) |
| D7 | Billing tables | Platform tables (`tenant_subscriptions`, `stripe_webhook_events`, `signup_requests`): no grant to `banyan_app`, read and written only through `PLATFORM_DB` from `ee/billing/**` | RLS on `tenant_subscriptions` |
| D8 | Employee limit | Core helper `withEmployeeSlot()` used by all 5 activation paths, serialized per tenant with `pg_advisory_xact_lock` | Check in one service only |

## Plans (placeholder prices, please set real ones)

| Plan | Price | Employees | Countries | Paid features |
|---|---|---|---|---|
| `FREE` | 0 | up to 10 | 1 | none |
| `PRO` | USD 3 per employee per month (placeholder) | unlimited | 3 | all except `SSO_SAML`, `AUDIT_LOG_EXPORT`, `MULTI_ENTITY` |
| `ENTERPRISE` | contact sales, set up by hand in Stripe | unlimited | unlimited | all |

## Error codes (all `StructuredHttpException`)

`SIGNUP_SLUG_TAKEN` 409, `SIGNUP_TOKEN_INVALID` 410, `SIGNUP_COOLDOWN` 429, `SIGNUP_CAPTCHA_FAILED` 400, `BILLING_ALREADY_SUBSCRIBED` 409, `BILLING_PLAN_NOT_PURCHASABLE` 400, `BILLING_NO_ACCOUNT` 404, `BILLING_PROVIDER_ERROR` 502. Validation errors use the existing generic `VALIDATION_FAILED` 400 with `field`, one error per response, same as the rest of the API.

---

### Task 1: Plan catalog, subscription table, `plan` entitlement source

**Goal:** A cloud tenant's subscription decides its features and limits.

**Files:**
- `apps/api/src/ee/billing/plans.ts`: create.
- `apps/api/src/ee/billing/schema.ts`: create; `tenant_subscriptions`.
- `apps/api/src/db/migrations/0080_tenant_subscriptions.sql`, `meta/_journal.json`: create / modify; ends with `REVOKE ALL ON tenant_subscriptions FROM banyan_app`.
- `apps/api/src/tenancy/table-classification.ts`: modify; add the 3 tables of this spec to `PLATFORM_TABLES`.
- `apps/api/src/ee/billing/plan.source.ts`: create.
- `apps/api/src/ee/billing/billing.module.ts`: create; re-binds `ENTITLEMENT_SOURCE` to `PlanSource`; imported by `EeModule` only when billing is enabled.

**Contracts:**
```ts
// plans.ts
export type PlanId = 'FREE' | 'PRO' | 'ENTERPRISE';
export interface PlanDefinition {
  id: PlanId; features: Feature[]; maxEmployees: number | null; maxCountries: number | null;
  stripePriceIdEnv: string | null;
}
export const PLANS: Record<PlanId, PlanDefinition>;
// FREE: [], 10, 1, null.  PRO: all minus SSO_SAML/AUDIT_LOG_EXPORT/MULTI_ENTITY, null, 3, 'STRIPE_PRICE_PRO_MONTHLY'.
// ENTERPRISE: all FEATURES, null, null, 'STRIPE_PRICE_ENTERPRISE'.
export function planForPriceId(priceId: string): PlanId | null;

// schema.ts
export const subscriptionStatus = pgEnum('subscription_status',
  ['TRIALING', 'ACTIVE', 'PAST_DUE', 'CANCELED', 'INCOMPLETE']);
export const tenantSubscriptions = pgTable('tenant_subscriptions', {
  tenantId: uuid('tenant_id').primaryKey().references(() => tenants.id, { onDelete: 'cascade' }),
  plan: text('plan').$type<PlanId>().notNull().default('FREE'),
  status: subscriptionStatus('status').notNull().default('ACTIVE'),
  stripeCustomerId: text('stripe_customer_id').unique(),
  stripeSubscriptionId: text('stripe_subscription_id').unique(),
  stripeSubscriptionItemId: text('stripe_subscription_item_id'),
  seats: integer('seats').notNull().default(0),
  currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }),
  cancelAtPeriodEnd: boolean('cancel_at_period_end').notNull().default(false),
  pastDueSince: timestamp('past_due_since', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
```

`PlanSource.resolve(tenantId)` reads through `PLATFORM_DB`:

| Row state | `status` | Features and limits |
|---|---|---|
| no row | `ACTIVE` | FREE |
| `ACTIVE` or `TRIALING` | `ACTIVE` | the row's plan |
| `PAST_DUE`, now < `pastDueSince` + 7 d | `GRACE`, `graceEndsAt` = `pastDueSince` + 7 d | the row's plan |
| `PAST_DUE`, later | `EXPIRED` | FREE |
| `CANCELED` or `INCOMPLETE` | `ACTIVE` | FREE |

**Behavior & edge cases:**
- New tenant -> FREE.
- PRO, card failed 2 days ago -> `GRACE`, PRO features on. 8 days ago -> FREE limits, data kept.
- Unknown `plan` value -> `UnknownPlanError` (500), no silent default.
- `banyan_app` runs `SELECT * FROM tenant_subscriptions` -> `permission denied`.

**Worked example:** row `{plan:'PRO', status:'PAST_DUE', pastDueSince:'2027-03-01T00:00Z'}`, now `2027-03-04` -> `{status:'GRACE', features:[8 PRO features], limits:{maxEmployees:null,maxCountries:3}, graceEndsAt:'2027-03-08T00:00:00.000Z'}`.

**Acceptance:**
- `tenant without subscription resolves to FREE`
- `ACTIVE PRO resolves to PRO features`
- `PAST_DUE within 7 days resolves to GRACE`
- `PAST_DUE after 7 days resolves to EXPIRED with FREE limits`
- `CANCELED resolves to FREE`
- `app role cannot read tenant_subscriptions`

**Out of scope:** annual pricing, coupons, trials (Q2).

---

### Task 2: Platform email and self-serve signup

**Goal:** A company creates its own tenant from the apex domain. No tenant exists until the email is confirmed.

**Files:**
- `apps/api/src/cron/email.service.ts`: modify; add `sendPlatformEmail()`.
- `apps/api/src/ee/billing/signup.controller.ts`, `signup.service.ts`: create.
- `apps/api/src/ee/billing/signup.cron.ts`: create; hourly delete of expired requests.
- `apps/api/src/db/migrations/0081_signup_requests.sql`, `meta/_journal.json`: create / modify; ends with `REVOKE ALL ON signup_requests FROM banyan_app`.
- `apps/api/src/app.module.ts`: modify; `ThrottlerModule` uses Redis storage (the BullMQ connection) when `DEPLOYMENT_MODE=cloud`.
- `apps/api/src/ee/billing/captcha.ts`: create; Cloudflare Turnstile check, active when `SIGNUP_TURNSTILE_SECRET` is set.
- `apps/web/src/ee/billing/signup-page.tsx`: create; route `/signup`, apex only.
- `apps/web/src/router.tsx`: modify; apex routes `/signup`, `/signup/verified`.
- `apps/web/src/providers/auth.tsx`: modify; on the apex host, skip `/api/auth/refresh` and `fetchMe`.

**Contracts:**
```ts
// email.service.ts
sendPlatformEmail(email: OutgoingEmail): Promise<SendResult>;
// Same provider as send(), but skips EmailRecipientFilterService and needs no tenant context.
// Used only for signup verification and billing alerts. ESLint: callable only from src/ee/billing/**.

// signup_requests (platform table)
export const signupRequests = pgTable('signup_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  tokenHash: text('token_hash').notNull().unique(),     // sha256 of the raw token
  email: text('email').notNull(),                       // lower-cased
  slug: text('slug').notNull(),
  companyName: text('company_name').notNull(),
  countryCode: text('country_code').notNull(),
  adminFullName: text('admin_full_name').notNull(),
  passwordHash: text('password_hash').notNull(),        // argon2, same params as users
  requestIp: text('request_ip').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),   // created + 24 h
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
```
```
GET  /api/public/slug-available?slug=acme
  -> 200 { "available": boolean, "reason"?: "INVALID" }     // taken and reserved both read as available:false
  throttle: 30 per minute per IP

POST /api/public/signup
  body { companyName (2..100), slug (Spec 01 regex), countryCode (in countries),
         admin: { fullName (2..100), email, password (existing rules) }, captchaToken? }
  -> 202 { "status": "VERIFICATION_SENT" }      // also returned when the email already has a
                                                 // pending request, so emails cannot be probed
  -> 409 SIGNUP_SLUG_TAKEN   when slug is a tenant, reserved, or held by another email's unexpired request
  -> 429 SIGNUP_COOLDOWN     more than 1 request per email per 10 min, or 3 per email per day
  -> 429 (throttler)         more than 5 per IP per hour
  -> 400 SIGNUP_CAPTCHA_FAILED / VALIDATION_FAILED

GET  /api/public/signup/verify?token=<64 hex>
  -> provisions the tenant (Spec 01 provision, status ACTIVE), deletes the request,
     302 https://{slug}.{TENANT_BASE_DOMAIN}/login?verified=1
  -> 410 SIGNUP_TOKEN_INVALID   unknown, used or expired token
  -> 409 SIGNUP_SLUG_TAKEN      slug became a tenant meanwhile; page links back to /signup
```
The hourly cron deletes `signup_requests` past `expiresAt`. No tenant rows exist for them, so nothing else needs deleting.

**Behavior & edge cases:**
- Valid signup -> one `signup_requests` row, one verification email via `sendPlatformEmail`, 202. No `tenants` row yet.
- Verify -> tenant, admin user, defaults (Spec 01 Task 1); request row gone; second click -> 410.
- Same email, two companies -> allowed (Spec 01 D5), subject to the cooldown.
- Two people request slug `acme` -> the second gets 409 while the first request is unexpired.
- A tenant's email allow-list never blocks signup emails (platform path).

**Worked example:**
```
POST https://banyan.app/api/public/signup
{"companyName":"Acme Ltd","slug":"acme","countryCode":"VN",
 "admin":{"fullName":"Lan Pham","email":"lan@acme.example.com","password":"correct-horse-battery"}}
-> 202 {"status":"VERIFICATION_SENT"}
Email: "Confirm Acme Ltd on Banyan: https://banyan.app/api/public/signup/verify?token=3f9a...c2"
Click -> tenants row acme ACTIVE -> 302 https://acme.banyan.app/login?verified=1
```

**Acceptance:**
- `signup stores one request and sends one email without creating a tenant`
- `verify provisions the tenant and redirects to its login`
- `verify with a used or expired token returns 410`
- `slug held by another pending request returns 409`
- `second request for the same email within 10 minutes returns 429 SIGNUP_COOLDOWN`
- `sixth signup from one IP within an hour returns 429`
- `slug-available does not distinguish taken from reserved`
- `expired requests are deleted by the cron`
- `raw token is never stored`
- `sendPlatformEmail delivers when the default tenant's allow-list would block the address`

**Out of scope:** marketing site design.

---

### Task 3: Checkout and Customer Portal

**Goal:** A tenant admin can upgrade, change card and cancel alone.

**Files:**
- `apps/api/src/ee/billing/billing.controller.ts`, `stripe.client.ts`: create.
- `.env.example`: modify; `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_PRO_MONTHLY`, `STRIPE_PRICE_ENTERPRISE`, `BILLING_ENABLED`, `SIGNUP_TURNSTILE_SECRET`.

**Contracts:** all routes need role `system_admin` in the current tenant; routes exist only when billing is enabled (otherwise 404).
```
GET  /api/billing/subscription
  -> 200 { plan, status: SubscriptionStatus | null, seats, currentPeriodEnd: string | null,
           cancelAtPeriodEnd, graceEndsAt: string | null, activeEmployees: number,
           maxEmployees: number | null }
POST /api/billing/checkout-session  { plan: "PRO" }
  -> 200 { url }
  -> 409 BILLING_ALREADY_SUBSCRIBED   (ACTIVE, TRIALING or PAST_DUE row exists)
  -> 400 BILLING_PLAN_NOT_PURCHASABLE (FREE, ENTERPRISE)
POST /api/billing/portal-session
  -> 200 { url }
  -> 404 BILLING_NO_ACCOUNT
```
Checkout: `mode: 'subscription'`, `line_items: [{ price, quantity: max(1, activeEmployees) }]`, `client_reference_id: tenantId`, `subscription_data.metadata.tenantId`, `customer_data`/`customer` reuse, `success_url: tenantBaseUrl(slug)/admin/billing?checkout=success`, `cancel_url: tenantBaseUrl(slug)/admin/billing`.

**Behavior & edge cases:**
- FREE tenant, 12 active -> Checkout with quantity 12.
- Already on PRO -> 409.
- HR user -> 403.
- Stripe error -> 502 `BILLING_PROVIDER_ERROR`; the Stripe message is logged only.

**Worked example:** acme (FREE, 12 active) `POST /api/billing/checkout-session {"plan":"PRO"}` -> Stripe gets `quantity: 12, client_reference_id: "7f3c...e21"` -> `{"url":"https://checkout.stripe.com/c/pay/cs_test_..."}`.

**Acceptance:**
- `checkout uses active employee count, minimum 1`
- `checkout returns 409 with a live subscription`
- `checkout for FREE or ENTERPRISE returns 400`
- `portal returns 404 without a Stripe customer`
- `non system_admin gets 403`
- `Stripe failure returns 502 without the Stripe message`
- `subscription response includes graceEndsAt while PAST_DUE`

**Out of scope:** in-app downgrade (Stripe portal handles it).

---

### Task 4: Stripe webhook

**Goal:** Stripe events keep `tenant_subscriptions` correct, each processed exactly once.

**Files:**
- `apps/api/src/ee/billing/stripe-webhook.controller.ts`: create; `POST /api/public/stripe/webhook`, `@SkipThrottle()`.
- `apps/api/src/ee/billing/stripe-webhook.service.ts`: create.
- `apps/api/src/main.ts`: modify; `rawBody: true`.
- `apps/api/src/db/migrations/0082_stripe_webhook_events.sql`, `meta/_journal.json`: create / modify; ends with `REVOKE ALL ON stripe_webhook_events FROM banyan_app`.

**Contracts:**
```ts
export const stripeWebhookEvents = pgTable('stripe_webhook_events', {
  eventId: text('event_id').primaryKey(),
  type: text('type').notNull(),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  processedAt: timestamp('processed_at', { withTimezone: true }),
  attempts: integer('attempts').notNull().default(0),
  error: text('error'),
});
```
Processing (all DB work through `PLATFORM_DB`):
1. `constructEvent(rawBody, signature, STRIPE_WEBHOOK_SECRET)`. Invalid -> 400, nothing stored.
2. `INSERT ... ON CONFLICT (event_id) DO NOTHING`.
3. In one transaction: `SELECT ... FOR UPDATE` the event row. `processed_at` set -> commit, 200. Otherwise `attempts + 1`, handle the event, set `processed_at`, clear `error`, commit, 200.
4. Handler throws -> the transaction rolls back. A separate statement stores `error` and `attempts`. Return 500 so Stripe retries; the retry finds `processed_at` null and processes again.
5. Tenant: `subscription.metadata.tenantId`, or `client_reference_id` on checkout, or a lookup by `stripe_customer_id` (needed for `invoice.*`). Not found -> `processed_at` set, `error = 'NO_TENANT'`, 200, alert logged.

| Event | Effect |
|---|---|
| `checkout.session.completed` | upsert `stripeCustomerId`, `stripeSubscriptionId`, then re-fetch the subscription and apply as below |
| `customer.subscription.created` / `.updated` | re-fetch from the Stripe API (so order does not matter); write `plan` (from price), `status`, `seats`, `stripeSubscriptionItemId`, `currentPeriodEnd`, `cancelAtPeriodEnd`; `past_due_since = CASE WHEN status = 'PAST_DUE' THEN COALESCE(past_due_since, now()) ELSE NULL END` |
| `customer.subscription.deleted` | `UPDATE ... SET status = 'CANCELED', plan = 'FREE' WHERE tenant_id = $t AND stripe_subscription_id = $subId` (an old subscription cannot overwrite a newer one) |
| `invoice.payment_failed` | tenant by `stripe_customer_id`; inside `runInTenant`, load `system_admin` users; email them with `sendPlatformEmail` |

Status mapping: `trialing` -> `TRIALING`, `active` -> `ACTIVE`, `past_due`/`unpaid` -> `PAST_DUE`, `canceled`/`incomplete_expired` -> `CANCELED`, `incomplete` -> `INCOMPLETE`. Unknown price id -> `error = 'UNKNOWN_PRICE'`, `processed_at` set, 200, alert.

After every change: `EntitlementService.invalidate(tenantId)`.

**Behavior & edge cases:**
- Same event delivered twice, even at the same moment -> handled once (row lock).
- Event fails once, Stripe retries -> processed on the retry.
- Three `updated` events while still past due -> `past_due_since` stays at the first one.
- `deleted` for an old subscription after the tenant re-subscribed -> no change.
- Burst of 50 events in a second -> no 429.

**Worked example:**
```
evt_1 customer.subscription.updated, sub_9 past_due, quantity 12, metadata.tenantId 7f3c...e21
-> plan PRO, status PAST_DUE, seats 12, past_due_since = 2027-03-01T10:00Z
evt_2 (2027-03-03) same subscription still past_due -> past_due_since unchanged
-> entitlements for acme: GRACE until 2027-03-08T10:00Z
```

**Acceptance:**
- `invalid signature returns 400 and stores nothing`
- `concurrent duplicate deliveries are processed once`
- `failed event is processed on retry`
- `repeated past_due updates keep the first past_due_since`
- `deleted event for an old subscription does not cancel the current one`
- `invoice.payment_failed emails the tenant's system_admin users`
- `event without a tenant is stored with NO_TENANT and returns 200`
- `webhook is not throttled`

**Out of scope:** tax (Stripe Tax is a dashboard switch; see Q3).

---

### Task 5: Employee limit and seat sync

**Goal:** FREE tenants stop at 10 active employees, safely under concurrency, and Stripe bills the real headcount.

**Files:**
- `apps/api/src/entitlements/employee-slot.ts`: create (core; Spec 02 limits apply to license keys too).
- The 5 activation paths from Context: modify; wrap the activating write in `withEmployeeSlot`.
- `apps/api/src/ee/billing/seat-sync.service.ts`, `seat-sync.cron.ts`: create; daily 01:00 UTC.

**Contracts:**
```ts
// employee-slot.ts
export async function withEmployeeSlot<T>(
  db: Db, adding: number, work: (tx: Db) => Promise<T>,
): Promise<T>;
// db.transaction(async tx => {
//   SELECT pg_advisory_xact_lock(hashtextextended('employee-limit:' || tenantId, 0));
//   active = SELECT count(*) FROM employees WHERE active = true;
//   await entitlements.assertLimit(tenantId, 'maxEmployees', active + adding);  // 402 PLAN_LIMIT_REACHED
//   return work(tx);
// })
// The activating insert/update must run on tx, inside work.

// seat-sync.service.ts
syncSeats(tenantId: string): Promise<{ previous: number; current: number; changed: boolean }>;
// Uses stripeSubscriptionItemId: subscriptionItems.update(itemId, { quantity, proration_behavior: 'create_prorations' })
```
Bulk import: one `withEmployeeSlot` per row, so rows before the limit are stored and the rest are reported as failed with `PLAN_LIMIT_REACHED`.

**Behavior & edge cases:**
- FREE tenant at 10 active creates an 11th -> 402 `PLAN_LIMIT_REACHED`, `params.max = 10`.
- Two admins add the 10th and 11th employee at the same moment -> exactly one succeeds.
- Import of 5 rows at 8 active -> rows 1-2 stored, rows 3-5 failed with `PLAN_LIMIT_REACHED`.
- PRO -> FREE with 25 active -> nobody is deactivated; new activations blocked until active < 10.
- PRO tenant 12 -> 15 active -> nightly quantity 15. No change -> no Stripe call. One tenant's Stripe error -> logged, others continue (`forEachTenant`).

**Worked example:** acme PRO, `seats = 12`, active 15 -> `syncSeats` -> `subscriptionItems.update('si_...', { quantity: 15 })` -> `{ previous: 12, current: 15, changed: true }`, row `seats = 15`.

**Acceptance:**
- `11th active employee on FREE returns 402 PLAN_LIMIT_REACHED` (for each of the 5 paths)
- `concurrent activations never exceed the limit`
- `bulk import stores rows up to the limit and reports the rest`
- `downgrade never deactivates employees`
- `syncSeats skips Stripe when unchanged`
- `syncSeats failure for one tenant does not stop others`

**Out of scope:** charging for inactive employees.

---

### Task 6: Billing page

**Goal:** Tenant admins see their plan and can upgrade or manage billing.

**Files:**
- `apps/web/src/ee/billing/billing-page.tsx`: create; `/admin/billing`, `system_admin` only.
- `apps/web/src/ee/routes.tsx`: modify; register the route (allowed import, Spec 02 Task 5a).
- `apps/web/src/components/app-shell.tsx`: modify; "Billing" nav item for `system_admin` when `GET /api/billing/subscription` is not 404.
- `apps/web/src/lib/i18n.ts`: modify; EN, ID, VI.

**Contracts:** `GET /api/billing/subscription`, `POST /api/billing/checkout-session`, `POST /api/billing/portal-session`; buttons redirect to the returned `url`.

**Behavior & edge cases:**
- FREE: "Free plan, {active}/10 employees" + "Upgrade to Pro".
- PRO: plan, seats, next billing date, "Manage billing".
- `PAST_DUE`: red banner "Payment failed. Update your card before {graceEndsAt} to keep Pro features."
- `cancelAtPeriodEnd`: "Pro ends on {currentPeriodEnd}."
- `?checkout=success`: refetch subscription and entitlements, show "Welcome to Pro" once.
- Non-admin on `/admin/billing` -> redirect home.

**Worked example:** acme FREE with 12 active -> "Free plan, 12/10 employees (over the limit: you cannot add employees)" and "Upgrade to Pro: about USD 36 per month for 12 employees".

**Acceptance:**
- `FREE tenant sees upgrade button and usage`
- `PAST_DUE tenant sees banner with graceEndsAt`
- `checkout=success refetches subscription and entitlements`
- `non admin is redirected`
- `billing nav item hidden when billing routes return 404`

**Out of scope:** invoice list (Stripe portal shows it).

---

## Open questions

- Q1: Real prices; annual billing?
- Q2: Free PRO trial on signup (`trial_period_days`)?
- Q3: Stripe or a merchant of record (Paddle / Lemon Squeezy)? Selling to companies in many countries means VAT/GST registrations with Stripe; a merchant of record handles it for a higher fee.
- Q4: Which legal entity receives the money.
