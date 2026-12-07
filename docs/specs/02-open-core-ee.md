# Spec 02: Open core and the paid `ee/` tier

Status: DRAFT rev 2 (addresses REVIEW-2026-12-06), awaiting review
Depends on: nothing for Tasks 1 to 4 (they use `DEFAULT_TENANT_ID` until Spec 01 Task 4 lands). Task 5 needs Spec 01 Task 4.
Blocks: Spec 03
Estimate: 3 to 4 days for Tasks 1 to 4, then 1 to 2 days per Task 5 sub-task

## Context

- The repo is AGPL-3.0 (`LICENSE`, `package.json` `"license": "AGPL-3.0-only"`).
- Two env flags exist today: `apps/web/src/lib/feature-flags.ts` and `apps/api/src/recruitment/feature-flags.ts`. No entitlement system.
- Auth is per controller: `@UseGuards(JwtAuthGuard, ...)`. The only global guard is `ThrottlerGuard` (`app.module.ts`).
- Errors use `StructuredHttpException` and the global `GlobalExceptionFilter` (`main.ts`). Spec 01 adds the prefixes `FEATURE_` and `PLAN_`.
- How tangled the candidate paid modules are with core (files outside the module that import it):
  - `cv`: only `app.module.ts`. Can move.
  - `receipts`: only `app.module.ts`. Can move. It is all AI receipt reading.
  - `ocr`: used by `llm` (core). Stays core.
  - `permissions`: imported by 46 core files (guard, route catalog). Stays core.
  - `google-calendar`: imported by 5 core files (`workflow`, `hr/leave.controller.ts`, `admin/calendar-sync.controller.ts`, modules).
  - `workflow`: imported by 10 core files. Stays core.
- `apps/api/src/upgrade/` turns user feedback into GitHub merge requests with an LLM. Internal developer tool, plus web parts (`router.tsx`, `screens/admin/reports/admin-feedback.tsx` bulk-upgrade, `permissions/route-catalog.ts`, `feedback/feedback.controller.ts`).

## Design decisions (review these first)

| # | Decision | Default in this spec | Alternative |
|---|---|---|---|
| D1 | Where paid code lives | Same public repo, `apps/api/src/ee/` and `apps/web/src/ee/`, own commercial `ee/LICENSE` | Private repo published as a package |
| D2 | What goes into `ee/` | Only (a) leaf modules (`cv`, `receipts`) and (b) implementations that core reaches through a DI token. Everything else is gated in place in core | Move every paid module (rejected: core imports `permissions`, `workflow` and `google-calendar` in 60+ places) |
| D3 | Self-hosted unlock | Offline Ed25519 license key in `BANYAN_LICENSE_KEY`, no call home | Online activation |
| D4 | Cloud unlock | Plan (Spec 03), same `EntitlementService` | Separate code path |
| D5 | Locked feature response | HTTP 402, `code: FEATURE_NOT_LICENSED`; web shows an upgrade card | 403 or hide |
| D6 | Contributions | CLA via cla-assistant | DCO only |
| D7 | Expired license | 14-day grace with a banner, then paid features lock; data stays readable | Lock immediately |

**What D2 means for licensing.** A feature gated in place lives in AGPL code. Anyone may delete the gate in their own fork, as the AGPL allows. Only code inside `ee/` is under the commercial license. So the moat for gated-in-place features is convenience and support, not the license. If you want a feature legally protected, its implementation has to move behind a DI token into `ee/` (like `GOOGLE_CALENDAR_SYNC` in Task 5d).

## Feature split (business decision, please edit)

| Feature key | Where the code ends up | How it is gated | Endpoints / files |
|---|---|---|---|
| Employees, leave, reimbursement, travel, notifications, recruitment, payroll engine, 1-step approvals, feature-guide chat, AI column mapping in employee import | core | not gated | |
| `AI_CV_SCAN` | `ee/cv` (moved, Task 5b) + core `admin/candidate-files.controller.ts` | `@RequiresFeature` | `POST /api/cv/scan/stream`, `POST /api/admin/candidates/:candidateId/files/:fileId/analyze/stream` |
| `AI_RECEIPT_OCR` | `ee/receipts` (moved, Task 5c) | `@RequiresFeature` | `POST /api/receipts/scan`, `POST /api/receipts/scan/stream` |
| `AI_INTERVIEW_ASSIST` | core `llm/interview-ai.controller.ts` | `@RequiresFeature` | `POST /api/admin/candidates/:candidateId/generate-interview-questions`, `.../score-fit` |
| `CUSTOM_ROLE_PERMISSIONS` | core `permissions/permissions.controller.ts` | `@RequiresFeature` on writes only; reading the matrix stays free | `PUT /api/permissions/admin/matrix/:role` |
| `MULTI_STEP_WORKFLOWS` | core `admin/workflows.controller.ts` | service check: a template with `steps.length > 1` | `POST /api/admin/workflows`, `PATCH /api/admin/workflows/:id` |
| `GOOGLE_CALENDAR_SYNC` | `ee/google-calendar` behind `CALENDAR_SYNC_HOOK` (Task 5d) | community binding is a no-op; enable route gated | `admin/calendar-sync.controller.ts` writes |
| `ADVANCED_REPORTS` | core | `@RequiresFeature` on non-CSV exports and AI summary | `reports/reports.controller.ts` (xlsx, pdf, sheets, summary), `reports/leave-reports.controller.ts` (xlsx), `admin/travel-report.controller.ts` (xlsx), `hr/reimbursement-report.controller.ts` (xlsx) |
| `EXTRA_COUNTRY_PACKS` | core | limit `maxCountries` | `admin/payroll-profiles.controller.ts` (create profile), `payroll/payroll-admin.controller.ts` (enable country) |
| `SSO_SAML`, `AUDIT_LOG_EXPORT`, `MULTI_ENTITY` | new, future specs | | |

Exact line-level endpoint lists are produced by the implementer of Task 3 and pasted into `apps/api/src/entitlements/feature-map.ts` (see Task 3).

## Boot configuration matrix

| `TENANCY_MODE` | `DEPLOYMENT_MODE` | `BILLING_ENABLED` | Entitlement source | Allowed |
|---|---|---|---|---|
| `single` (default) | unset (self-hosted) | unset/false | license key if `BANYAN_LICENSE_KEY` set, else community | yes |
| `multi` | unset | unset/false | license key or community, same for every tenant | yes (a group hosting its subsidiaries) |
| `multi` | `cloud` | `true` | plan (Spec 03) | yes |
| `multi` | `cloud` | false | community for every tenant | yes, logs a warning (staging) |
| `single` | `cloud` | any | | boot error `DEPLOYMENT_MODE=cloud needs TENANCY_MODE=multi` |
| any | unset | `true` | | boot error `BILLING_ENABLED needs DEPLOYMENT_MODE=cloud` |

`apps/api/src/config/edition.config.ts` validates this at boot.

---

### Task 1: Entitlement core

**Goal:** One place that answers "may this tenant use feature X?", for backend and frontend.

**Files:**
- `packages/shared/src/features.ts`: create.
- `apps/api/src/config/edition.config.ts`: create; the matrix above.
- `apps/api/src/entitlements/entitlement-source.ts`: create; interface, `ENTITLEMENT_SOURCE` token, `CommunitySource`.
- `apps/api/src/entitlements/entitlement.service.ts`: create.
- `apps/api/src/entitlements/entitlements.module.ts`: create; global; binds `ENTITLEMENT_SOURCE` to `CommunitySource`.
- `apps/api/src/entitlements/entitlements.controller.ts`: create; `GET /api/entitlements`.
- `apps/api/src/entitlements/current-tenant.ts`: create.

**Contracts:**
```ts
// packages/shared/src/features.ts
export const FEATURES = [
  'MULTI_STEP_WORKFLOWS', 'AI_CV_SCAN', 'AI_RECEIPT_OCR', 'AI_INTERVIEW_ASSIST',
  'CUSTOM_ROLE_PERMISSIONS', 'GOOGLE_CALENDAR_SYNC', 'ADVANCED_REPORTS',
  'EXTRA_COUNTRY_PACKS', 'SSO_SAML', 'AUDIT_LOG_EXPORT', 'MULTI_ENTITY',
] as const;
export type Feature = (typeof FEATURES)[number];
export type EntitlementStatus = 'COMMUNITY' | 'ACTIVE' | 'GRACE' | 'EXPIRED';
export interface Entitlements {
  status: EntitlementStatus;
  features: Feature[];
  limits: { maxEmployees: number | null; maxCountries: number | null };  // null = unlimited
  expiresAt: string | null;
  graceEndsAt: string | null;
}

// entitlement-source.ts
export const ENTITLEMENT_SOURCE = Symbol('ENTITLEMENT_SOURCE');
export interface EntitlementSource {
  readonly name: 'community' | 'license-key' | 'plan';
  resolve(tenantId: string): Promise<Entitlements>;
}

// current-tenant.ts
export function currentTenantId(): string;
// findTenantContext()?.tenantId from Spec 01, or DEFAULT_TENANT_ID if Spec 01 is not merged yet

// entitlement.service.ts
export class EntitlementService {
  get(tenantId: string): Promise<Entitlements>;      // cached 60 s per tenant
  has(tenantId: string, feature: Feature): Promise<boolean>;
  assert(tenantId: string, feature: Feature): Promise<void>;    // throws 402 FEATURE_NOT_LICENSED
  assertLimit(tenantId: string, limit: 'maxEmployees' | 'maxCountries', wouldBe: number): Promise<void>;
  // throws 402 PLAN_LIMIT_REACHED when wouldBe > limit (null limit never throws)
  invalidate(tenantId: string): void;
}
```
`EeModule` (Task 2) and the billing module (Spec 03) re-bind `ENTITLEMENT_SOURCE` with `{ provide: ENTITLEMENT_SOURCE, useClass: ... }`. Core never imports their classes.

`GET /api/entitlements` (any signed-in user) -> 200 `Entitlements` for `currentTenantId()`.

Community: `features: []`, `maxEmployees: null`, `maxCountries: 1`. Self-hosted free users are never capped on headcount.

**Behavior & edge cases:**
- No license, self-hosted -> `COMMUNITY`, no features, one country.
- Source throws -> error propagates, request fails 500. Never a silent grant or deny.
- `GRACE` -> features still granted.
- Invalid matrix combination -> boot error from `edition.config.ts`.

**Worked example:**
```
GET /api/entitlements -> 200
{"status":"COMMUNITY","features":[],"limits":{"maxEmployees":null,"maxCountries":1},"expiresAt":null,"graceEndsAt":null}
```

**Acceptance:**
- `community source grants no paid features and one country`
- `entitlement service caches per tenant for 60 seconds`
- `invalidate forces the next get to re-resolve`
- `source error propagates`
- `assertLimit throws PLAN_LIMIT_REACHED only above the limit`
- `edition config rejects BILLING_ENABLED without DEPLOYMENT_MODE=cloud`

**Out of scope:** plan source (Spec 03).

---

### Task 2: Offline license key source

**Goal:** A self-hosted customer sets `BANYAN_LICENSE_KEY` and paid features unlock, with no network call.

**Files:**
- `apps/api/src/ee/ee.module.ts`: create; binds `ENTITLEMENT_SOURCE` to `LicenseKeySource` when `BANYAN_LICENSE_KEY` is set and billing is off.
- `apps/api/src/ee/license/license-key.source.ts`: create.
- `apps/api/src/ee/license/public-keys.ts`: create.
- `apps/api/src/ee/license/license-key.source.test.ts`: create; signs with a test key pair.
- `apps/api/src/app.module.ts`: modify; import `EeModule` (one of the two allowed core-to-ee imports, Task 5a).
- `docs/self-hosting/license.md`: create.

**Contracts:**
License key: compact JWS, protected header `{ alg: "EdDSA", kid: "banyan-2026-1" }`.
```ts
interface LicensePayload {
  lid: string; sub: string; plan: 'PRO' | 'ENTERPRISE';
  features: Feature[]; maxEmployees: number | null; maxCountries: number | null;
  iat: number; exp: number;    // unix seconds
}
// public-keys.ts
export const LICENSE_PUBLIC_KEYS: Readonly<Record<string, string>>;   // kid -> PEM (SPKI)
```
Verification, done once at boot and cached:
1. `jose.compactVerify(token, (header) => importSPKI(LICENSE_PUBLIC_KEYS[header.kid], 'EdDSA'))`. Unknown `kid`, `alg !== 'EdDSA'`, bad signature or malformed token -> boot fails with `Invalid BANYAN_LICENSE_KEY: <reason>`.
2. Parse the payload JSON and check the field types. Do NOT use `jwtVerify`: it throws on an expired `exp`, which would crash boot during the grace period.
3. Status is computed on every `resolve()` against the current time:
   - now < `exp` -> `ACTIVE`, payload features and limits.
   - `exp` <= now < `exp` + 14 d -> `GRACE`, same features, `graceEndsAt = exp + 14 d`.
   - now >= `exp` + 14 d -> `EXPIRED`, community features and limits.
4. Unknown feature names are dropped and logged once.

Key rotation: add a new `kid` to `LICENSE_PUBLIC_KEYS`; old keys keep working until removed in a later release.

**Behavior & edge cases:**
- Valid key, 30 days left -> `ACTIVE`.
- Key expired 3 days ago -> app boots, `GRACE`, `graceEndsAt` 11 days ahead.
- Key expired 20 days ago -> app boots, `EXPIRED`, no paid features.
- Process running across the expiry moment -> next `resolve()` (after the 60 s cache) returns `GRACE`, no restart needed.
- One character changed in the signature, or `alg: HS256` -> boot fails.

**Worked example:**
```
payload {lid:"lic_01",sub:"Acme Ltd",plan:"PRO",features:["AI_CV_SCAN","SSO_SAML"],
         maxEmployees:200,maxCountries:3,iat:1796515200,exp:1828051200}
         (iat = 2026-12-06T00:00Z, exp = 2027-12-06T00:00Z)
now = 2027-01-15 -> {"status":"ACTIVE","features":["AI_CV_SCAN","SSO_SAML"],
  "limits":{"maxEmployees":200,"maxCountries":3},"expiresAt":"2027-12-06T00:00:00.000Z","graceEndsAt":null}
now = 2027-12-10 -> status "GRACE", graceEndsAt "2027-12-20T00:00:00.000Z"
now = 2027-12-21 -> status "EXPIRED", features [], limits {maxEmployees:null,maxCountries:1}
```

**Acceptance:**
- `valid key resolves to ACTIVE`
- `expired key within 14 days boots and resolves to GRACE`
- `key more than 14 days expired boots and resolves to EXPIRED`
- `tampered signature fails boot`
- `HS256 token fails boot`
- `unknown kid fails boot`
- `unknown feature names are dropped`

**Out of scope:** the key-issuing CLI and private key (kept outside this repo).

---

### Task 3: Gate the backend

**Goal:** Paid endpoints reject callers without the feature, always after authentication.

**Files:**
- `apps/api/src/entitlements/requires-feature.decorator.ts`: create.
- `apps/api/src/entitlements/feature.guard.ts`: create; NOT registered as `APP_GUARD`.
- `apps/api/src/entitlements/feature-map.ts`: create; the endpoint-to-feature table, checked by a test.
- Endpoint files from the Feature split table: modify; add the decorator or the service check.

**Contracts:**
```ts
export function RequiresFeature(feature: Feature) {
  return applyDecorators(
    SetMetadata(REQUIRED_FEATURE_KEY, feature),
    UseGuards(JwtAuthGuard, FeatureGuard),   // auth always runs first inside this decorator
  );
}
// FeatureGuard: reads metadata (handler, then class); calls
// entitlements.assert(currentTenantId(), feature).

// feature-map.ts
export const FEATURE_MAP: ReadonlyArray<{ method: string; path: string; feature: Feature }>;
```
Errors (both `StructuredHttpException`, so `GlobalExceptionFilter` passes them through):
```json
402 { "statusCode": 402, "error": "Payment Required", "code": "FEATURE_NOT_LICENSED",
      "message": "This feature needs a paid plan.", "params": { "feature": "AI_CV_SCAN" } }
402 { "statusCode": 402, "error": "Payment Required", "code": "PLAN_LIMIT_REACHED",
      "message": "Your plan allows 1 country.", "params": { "limit": "maxCountries", "max": 1 } }
```
`MULTI_STEP_WORKFLOWS` is a service check in `WorkflowsController` create/update: `steps.length > 1` -> `entitlements.assert(...)`. `EXTRA_COUNTRY_PACKS`: before creating a payroll profile or enabling a country whose code is not yet used, call `assertLimit(tenant, 'maxCountries', distinctCountriesInUse + 1)`.

A test walks the Nest router and checks every `FEATURE_MAP` entry carries matching `@RequiresFeature` metadata, and every `@RequiresFeature` route is in `FEATURE_MAP`.

**Behavior & edge cases:**
- Community tenant `POST /api/cv/scan/stream` -> 402 `FEATURE_NOT_LICENSED`, before any SSE headers are written.
- Anonymous `POST /api/cv/scan/stream` -> 401, never 402.
- Licensed tenant -> passes.
- Community tenant saves a workflow template with 1 step -> 201; with 3 steps -> 402.
- Community tenant creates a payroll profile in a second country -> 402 `PLAN_LIMIT_REACHED`, `params.max = 1`.

**Worked example:** community HR user, `POST /api/receipts/scan` -> `402 {"statusCode":402,"error":"Payment Required","code":"FEATURE_NOT_LICENSED","message":"This feature needs a paid plan.","params":{"feature":"AI_RECEIPT_OCR"}}`

**Acceptance:**
- `guard returns 402 FEATURE_NOT_LICENSED when the feature is missing`
- `anonymous request gets 401 before the feature check`
- `licensed tenant passes`
- `multi-step workflow template returns 402 on community, 1-step succeeds`
- `second-country payroll profile returns 402 PLAN_LIMIT_REACHED`
- `feature map and decorators agree`

**Out of scope:** moving code into `ee/` (Task 5).

---

### Task 4: Gate the frontend

**Goal:** Locked features show an upgrade card instead of broken screens.

**Files (all core, so core screens can use them):**
- `apps/web/src/components/entitlements/use-entitlements.ts`: create.
- `apps/web/src/components/entitlements/feature-gate.tsx`: create.
- `apps/web/src/components/entitlements/upgrade-card.tsx`: create.
- `apps/web/src/components/entitlements/license-banner.tsx`: create; mounted in `components/app-shell.tsx`.
- `apps/web/src/lib/api.ts`: modify; both `apiFetch` and `apiStreamFetch` turn a 402 into typed `FeatureNotLicensedError` / `PlanLimitReachedError`.
- `apps/web/src/lib/i18n.ts`: modify; EN, ID, VI.

**Contracts:**
```tsx
export function useEntitlements(): { data?: Entitlements; isLoading: boolean };
export function useFeature(feature: Feature): boolean;   // false while loading
export function FeatureGate(props: { feature: Feature; children: ReactNode; fallback?: ReactNode }): JSX.Element;
// fallback defaults to <UpgradeCard feature={feature} />
```
Upgrade card links to `VITE_UPGRADE_URL`; in cloud mode, to `/admin/billing` (Spec 03).

**Behavior & edge cases:**
- Community user opens CV scan -> upgrade card, no API call.
- Loading -> renders nothing.
- A request or stream still gets 402 -> toast with the upgrade message, entitlements refetched.
- `GRACE` -> banner "Your license expired on {date}. Paid features stop on {graceEndsAt}."

**Worked example:** `<FeatureGate feature="AI_CV_SCAN"><CvScanPanel/></FeatureGate>` with `features: []` renders the card "AI CV scan is part of Banyan Pro."

**Acceptance:**
- `FeatureGate renders children when granted, UpgradeCard when missing, nothing while loading`
- `402 from apiFetch refetches entitlements and shows a toast`
- `402 from apiStreamFetch refetches entitlements and shows a toast`
- `grace banner shows both dates`

**Out of scope:** the pricing page.

---

### Task 5a: Boundary, CI job, licenses, remove `upgrade`

**Goal:** The `ee/` split is enforced by lint and CI, and the internal upgrade tool is gone.

**Files:**
- `apps/api/src/ee/LICENSE`, `apps/web/src/ee/LICENSE`: create; commercial license text (Q2).
- `NOTICE` and `README.md` "Editions" section: create / modify. Root `LICENSE` stays the unmodified AGPL text.
- `eslint.config.mjs`: modify; boundary rule.
- `apps/api/src/ee.stub/ee.module.ts`, `apps/web/src/ee.stub/routes.tsx`: create; empty community stubs.
- `.github/workflows/ci.yml`: modify; core-only job.
- Remove `upgrade`: `apps/api/src/upgrade/`, its import in `app.module.ts`, upgrade route keys in `permissions/route-catalog.ts`, upgrade endpoints in `feedback/feedback.controller.ts`, routes in `apps/web/src/router.tsx`, bulk-upgrade UI in `screens/admin/reports/admin-feedback.tsx`, and their tests. Migrations stay.

**Contracts:**
- ESLint `no-restricted-imports` outside `**/ee/**`: forbid `@/ee/*` and relative paths into `ee/`. Exceptions: `apps/api/src/app.module.ts` may import `@/ee/ee.module`; `apps/web/src/router.tsx` may import `@/ee/routes`.
- Core-only CI job: delete `apps/api/src/ee` and `apps/web/src/ee`, copy the stubs into their place, then `pnpm typecheck && pnpm lint && pnpm test`. Must pass.

**Behavior & edge cases:**
- Core file imports `@/ee/cv/...` -> lint error.
- Calls to removed upgrade routes -> 404.

**Worked example:** `apps/api/src/hr/employees.controller.ts` adds `import { x } from '@/ee/cv/cv.service'` -> `pnpm lint` fails: `'@/ee/cv/cv.service' import is restricted: core code must not depend on ee/.`

**Acceptance:**
- `lint fails when core imports from ee`
- `core-only CI job passes`
- `upgrade routes return 404`
- `root LICENSE is byte-identical to the AGPL-3.0 text`

---

### Task 5b: Move `cv` to `ee/cv`

**Files:** `apps/api/src/cv/**` -> `apps/api/src/ee/cv/**`; `ee.module.ts` imports `CvModule`; `app.module.ts` drops it.
**Contract:** routes and behavior unchanged; `@RequiresFeature('AI_CV_SCAN')` stays on the controller. `cv_summaries` table stays in the core schema, so a downgraded tenant keeps its data.
**Acceptance:** `CV routes behave as before with a license`; `core-only job passes without ee/cv`; `community gets 402 from the cv routes`. With `ee/` removed (core-only build), the cv routes return 404. The web screen is wrapped in `FeatureGate`, so users see the upgrade card, not a broken page.

### Task 5c: Move `receipts` to `ee/receipts`

Same shape as 5b. `ocr` stays core (used by `llm`). Receipt upload without AI scanning is part of reimbursement (core) and is not touched.
**Acceptance:** `receipt scan routes behave as before with a license`; `core-only job passes without ee/receipts`; `manual reimbursement with an attached receipt works on community`.

### Task 5d: Google Calendar behind `CALENDAR_SYNC_HOOK`

**Files:**
- `apps/api/src/calendar-hook/calendar-sync.hook.ts`: create (core).
- `apps/api/src/google-calendar/**` -> `apps/api/src/ee/google-calendar/**`.
- `workflow/workflow.service.ts`, `workflow/workflow.module.ts`, `hr/leave.controller.ts`, `hr/hr.module.ts`, `admin/calendar-sync.controller.ts`, `admin/admin.module.ts`: modify; inject the token, stop importing `@/google-calendar`.

**Contracts:**
```ts
export const CALENDAR_SYNC_HOOK = Symbol('CALENDAR_SYNC_HOOK');
export interface CalendarSyncHook {
  onLeaveApproved(leaveRequestId: string): Promise<void>;
  onLeaveCancelled(leaveRequestId: string): Promise<void>;
  isEnabled(): Promise<boolean>;
}
// core binds NoopCalendarSyncHook (all no-ops, isEnabled false); EeModule re-binds the Google one.
```
The exact method list comes from what the 5 call sites use today. The implementer lists them first and adjusts the interface to match. That change does not need a new review as long as no call site changes behavior.

**Acceptance:** `leave approval calls the hook`; `community binding does nothing and reports disabled`; `core-only job passes without ee/google-calendar`.

---

## Open questions

- Q1: Confirm the feature split, and accept that gated-in-place features (workflows, permissions editing, reports, interview AI, country packs) remain AGPL code.
- Q2: Commercial `ee/LICENSE` text (adapt PostHog EE or Cal.com) and a lawyer check before the first sale.
- Q3: Set up cla-assistant before the first outside contribution.
