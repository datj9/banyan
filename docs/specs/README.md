# Specs: Banyan as an open-core SaaS

Rev 2, 2026-12-06: all three specs rewritten to address the 39 findings in [REVIEW-2026-12-06.md](REVIEW-2026-12-06.md).

| Spec | What it delivers | Tasks | Estimate | Depends on |
|---|---|---|---|---|
| [01 Multi-tenancy](01-multi-tenancy.md) | Many companies on one deployment, isolated by Postgres RLS and composite foreign keys | 9 | 3 to 4 weeks | none |
| [02 Open core and `ee/`](02-open-core-ee.md) | Feature gating, offline license keys, paid code under `ee/` | 4 + 5a to 5d | 3 to 4 days, then 1 to 2 days per 5x | 5x needs 01 Task 4 |
| [03 Plans, billing, signup](03-billing-plans-signup.md) | Stripe subscriptions, per-employee pricing, self-serve signup | 6 | 1.5 weeks | 01, 02 |
| [04 Portable runtime](04-portable-runtime.md) | Same image on VPS/EC2, ECS/k8s, Lambda, Cloudflare Containers; monolith or services by env; Compose, Helm, Terraform/OpenTofu | 9 | 2.5 to 3 weeks | Tasks 1-3 start anytime; queue/cron tenant parts need 01 Task 6 |

Order:
1. Spec 01 Tasks 1 to 4 and Spec 02 Tasks 1 to 4 in parallel (Spec 02 uses `DEFAULT_TENANT_ID` until 01 Task 4 merges).
2. Spec 01 Tasks 5 to 9 and Spec 02 Tasks 5a to 5d.
3. Spec 03.

Spec 04 Phase 0 (cheap demo on one VPS, 1 to 2 days, no code changes) can ship first. The rest of Spec 04 runs alongside: its Tasks 1, 2, 3 and 5 keep today's behavior as the default, so they can merge at any point.

## Main changes in rev 2

- **Spec 01 D2:** no transaction per request. A `TenantPool` binds each statement (or each explicit transaction) to the tenant. Today's autocommit behavior stays the same, so catch-and-continue code, BullMQ jobs and slow AI calls keep working. Tenant context is set in middleware, before guards.
- **Spec 01:** `NULLIF` on every `current_setting`, composite FKs, `notification_settings` keyed per tenant, no `FORCE RLS`, platform secrets locked down in multi mode (new Task 8), S3 fully wrapped.
- **Spec 02:** only leaf modules (`cv`, `receipts`) and DI-token implementations (`google-calendar`) move to `ee/`; the rest is gated in place. This means gated-in-place features stay AGPL code (see Spec 02 D2). License check no longer crashes on expiry. 401 always comes before 402.
- **Spec 03:** no tenant until the email is verified, platform email path, idempotent webhook with row locks, employee limit on all 5 activation paths with an advisory lock.

## Decisions that block implementation

1. Spec 02 Q1: the feature split, including that gated-in-place features remain AGPL.
2. Spec 01 Q2: the cloud base domain.
3. Spec 03 Q1 and Q3: prices, and Stripe versus a merchant of record.
4. Spec 04 Q2: the timezone your current installs run cron in (Q1 resolved: cheap single-VPS demo first, Spec 04 Phase 0).

## Follow-up specs (not planned yet)

- Tenant data export and offboarding (uses Spec 01 `purge`, plus the tenant's S3 prefix).
- Restoring one tenant from backup.
- Cron at each tenant's local time (`tenants.timezone`).
- Rules for online migrations at scale (`CREATE INDEX CONCURRENTLY`, `NOT VALID` constraints).
- Per-tenant encryption keys (Spec 01 D9) and per-tenant Google credentials (Spec 01 Task 8).
