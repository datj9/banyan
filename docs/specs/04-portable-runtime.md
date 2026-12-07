# Spec 04: Portable runtime and deployment

Status: DRAFT, awaiting review
Depends on: Spec 01 Task 6 (queue payloads carry `tenantId`, cron uses `forEachTenant`). Tasks 1 to 3 can start before that and add `tenantId` when Spec 01 lands.
Blocks: nothing
Estimate: 2.5 to 3 weeks (about 1 week of it is Task 8, Terraform)

## Goal

One codebase and one Docker image run on a VPS, EC2, ECS, Kubernetes, AWS Lambda and Cloudflare Containers, as a monolith or as separate services. Choosing a target changes environment variables and deployment files only, never application code.

## Context

- One entry point, `apps/api/src/main.ts`: builds the Nest app and calls `app.listen`. `apps/api/Dockerfile` ends with `CMD ["node", "dist/main.js"]` and installs `poppler-utils` (a system binary used for PDFs).
- Cron: 7 `@Cron` jobs in `cron/cron.scheduler.ts` (4), `google-calendar/google-calendar.cron.ts`, `workflow/workflow.cron.ts`, `hr/exchange-rate-auto-fetch.service.ts`. `cron.scheduler.ts` runs only when `ENABLE_CRON=true`; the others always run. `CronController` (`/api/cron/*`, `CronAuthGuard`) can trigger some jobs over HTTP.
- Queues: 2 BullMQ queues. Producers inject a `Queue` built in `recruitment.module.ts` and `payroll.module.ts`. Workers (`offer-delivery.processor.ts`, `payslip-password.processor.ts`) start in `onApplicationBootstrap` in every API process. `redisConnection()` lives in `llm/llm.module.ts`.
- Long requests: 4 SSE endpoints and LLM/OCR calls up to 180 s.
- Native and system dependencies: `argon2` (native addon), `tesseract.js`, `pdfkit`, `poppler-utils`.

### Why not Cloudflare Workers for the API

The API cannot run on Workers without a rewrite: Express (under NestJS) does not run on the Workers runtime, `argon2` is a native addon, BullMQ needs a long-lived TCP connection to Redis, and `poppler-utils` is a system binary. On Cloudflare, this spec uses **Cloudflare Containers** for the API (the same image) and **Cloudflare Pages** for the web app. Running the API on Workers would mean porting it to a framework such as Hono, which is out of scope.

## Design decisions (review these first)

| # | Decision | Default in this spec | Alternative |
|---|---|---|---|
| D1 | What a process does | `BANYAN_ROLES` = any of `api`, `worker`, `scheduler`. Default all three (monolith) | Separate builds per service |
| D2 | Splitting the API into services | Every API process loads every module. `BANYAN_API_MODULES` limits which route groups it answers; others get 404. The load balancer routes by path prefix | Load only some Nest modules (rejected: modules import each other, high risk of boot failures for little memory saved) |
| D3 | Data | One shared Postgres for all services | Database per service (a different project) |
| D4 | Lambda HTTP | **AWS Lambda Web Adapter** (LWA): the same `node dist/main.js` server runs inside Lambda, with response streaming for SSE. No Lambda handler code | `@codegenie/serverless-express` handler (needs its own entry file, no streaming) |
| D5 | Lambda queue and cron events | LWA forwards non-HTTP events (SQS, EventBridge) as `POST` to a local path. The app handles them at `/internal/events` | One handler file per event type |
| D6 | Queues | `JobQueue` interface with drivers `bullmq`, `sqs`, `inline` | BullMQ everywhere (rejected: Lambda cannot host a BullMQ worker) |
| D7 | Cron | `@ScheduledJob` registry with drivers `in-process` and `external`. Every run claims a row in `scheduled_job_runs` first, so any number of schedulers never runs a slot twice | Make sure only one scheduler exists (fragile) |
| D8 | Infrastructure as code | Terraform HCL that also runs on OpenTofu. Used for cloud targets only. VPS uses Docker Compose, Kubernetes uses Helm | AWS SAM / SST (AWS only) |
| D9 | Web app | Static build served by nginx (VPS, k8s), S3 + CloudFront (AWS), or Cloudflare Pages | Server-side rendering (not needed) |

## Phase 0: cheap demo (do this first)

**Goal:** A public demo for about 5 EUR a month, with no Spec 04 code changes. The app already runs as a monolith in one process today, so the demo only needs Task 6's `compose.yml` plus TLS and backups.

| Piece | Choice | Monthly cost |
|---|---|---|
| Server | One VPS, 2 vCPU, 4 GB RAM, arm64 or amd64 (for example Hetzner CX22 / CAX11) | about 4 to 5 EUR |
| App | `compose.yml`: postgres, redis, api (monolith), web, `migrate` one-shot | 0 |
| TLS and routing | Caddy container in front of web and api, automatic Let's Encrypt | 0 |
| File storage | Cloudflare R2 free tier (10 GB) through the existing S3 client; MinIO in Compose if R2 is not wanted | 0 |
| Backups | Nightly `pg_dump` container, gzip, upload to the same R2 bucket under `backups/`, keep 7 | 0 |
| Email | Mailpit in Compose (demo users never get real email), or a free SMTP tier | 0 |
| Domain | Any domain, or a subdomain of one you own | 0 to 1 |

**Files (subset of Task 6, no Task 1 to 5 dependency):**
- `deploy/compose/compose.yml`: create, as in Task 6, but no `roles` in the health response yet.
- `deploy/compose/compose.demo.yml`: create; adds `caddy`, `pg-backup`, `mailpit`; sets `ENABLE_CRON=true`.
- `deploy/compose/Caddyfile`: create; `{$DOMAIN}` -> `/api/*` to api:3000, everything else to web:80.
- `deploy/compose/.env.example`: create.
- `deploy/compose/README.md`: create; "fresh VPS to running demo in 15 minutes".

**Worked example:**
```
ssh root@<vps> 'curl -fsSL https://get.docker.com -o /tmp/d.sh && sh /tmp/d.sh'
git clone <repo> && cd banyan/deploy/compose && cp .env.example .env   # set DOMAIN, secrets, R2 keys
docker compose -f compose.yml -f compose.demo.yml up -d
curl https://<domain>/api/health -> {"status":"ok"}
```

**Acceptance:**
- `fresh VPS reaches healthy https in one compose command`
- `pg-backup writes a dump to R2 and a restore into an empty postgres works`
- `stack uses under 2.5 GB RAM at idle`

**Why not Lambda for the demo:** it is cheaper at zero traffic (free tier plus a free Postgres such as Neon), but it needs Tasks 2 to 4 first (about 1.5 weeks) and NestJS cold starts take seconds. The VPS needs no code.

Every later target (Lambda, ECS, Kubernetes, Cloudflare) stays in this spec and follows after the demo.

## Target matrix

| Target | Image start command | Roles | `QUEUE_DRIVER` | `SCHEDULER_DRIVER` | Cron trigger |
|---|---|---|---|---|---|
| VPS / EC2, monolith (Compose) | `node dist/main.js` | `api,worker,scheduler` | `bullmq` | `in-process` | inside the process |
| ECS / Kubernetes, services | same | one role per service | `bullmq` | `in-process` on the scheduler service | inside the scheduler service |
| AWS Lambda | same, plus the LWA extension | HTTP function: `api`; event function: `worker,scheduler` | `sqs` | `external` | EventBridge Scheduler -> event function |
| Cloudflare Containers | same | `api,worker` | `bullmq` (external Redis) | `external` | Cron Trigger Worker -> `POST /api/cron/:job` |
| Tests, tiny installs | | all | `inline` | `in-process` | inside the process |

`apps/api/src/config/runtime.config.ts` validates the combination at boot (Task 5).

---

### Task 1: Roles and one bootstrap

**Goal:** One entry point whose behavior is set by `BANYAN_ROLES` and `BANYAN_API_MODULES`.

**Files:**
- `apps/api/src/bootstrap/create-app.ts`: create; everything `main.ts` configures today (logger, helmet, cookies, CORS, prefix, filters, pipes, Swagger).
- `apps/api/src/bootstrap/roles.ts`: create.
- `apps/api/src/bootstrap/route-groups.ts`: create.
- `apps/api/src/bootstrap/route-group.middleware.ts`: create.
- `apps/api/src/main.ts`: modify; becomes about 15 lines.
- `apps/api/src/health.controller.ts`: modify; reports roles and route groups.

**Contracts:**
```ts
// roles.ts
export type Role = 'api' | 'worker' | 'scheduler';
export function getRoles(): ReadonlySet<Role>;   // env BANYAN_ROLES, comma list, default all three
// unknown name or empty list -> boot error `Invalid BANYAN_ROLES "<value>"`

// route-groups.ts
export const ROUTE_GROUPS = {
  core:        ['/api/auth', '/api/employees', '/api/admin', '/api/leave', '/api/notifications', /* ... */],
  payroll:     ['/api/payroll', '/api/admin/payroll'],
  recruitment: ['/api/recruitment', '/api/admin/candidates', '/api/offers'],
  reports:     ['/api/reports'],
  ai:          ['/api/cv', '/api/receipts', '/api/feature-guide', '/api/llm'],
} as const satisfies Record<string, readonly string[]>;
export type RouteGroup = keyof typeof ROUTE_GROUPS;
export function getApiRouteGroups(): ReadonlySet<RouteGroup>;   // env BANYAN_API_MODULES, default all
// The implementer fills the exact prefixes from the controllers; a test asserts every
// registered route matches exactly one group (longest prefix wins).
```
- `main.ts`: `const app = await createApp(); if (roles.has('api') || lambdaEventsEnabled()) await app.listen(port); else await app.init();`. A worker-only or scheduler-only process has no HTTP port except `/api/health` on `HEALTH_PORT` (for container health checks).
- `route-group.middleware.ts`: requests outside the enabled groups get 404 `{ code: "ROUTE_NOT_SERVED" }`. `/api/health`, `/api/public/*` and `/internal/events` are always served.
- Worker and scheduler code checks `getRoles()` at startup (Tasks 2 and 3), not at import.

**Behavior & edge cases:**
- No env set -> exactly today's behavior: one process serves all routes, runs workers and cron.
- `BANYAN_ROLES=worker` -> no API routes, consumers running, `/api/health` on `HEALTH_PORT` returns `{ roles: ["worker"] }`.
- `BANYAN_ROLES=api BANYAN_API_MODULES=payroll` -> `GET /api/payroll/...` works, `GET /api/employees` -> 404 `ROUTE_NOT_SERVED`.
- `BANYAN_ROLES=foo` -> boot error.

**Worked example:**
```
BANYAN_ROLES=api BANYAN_API_MODULES=core,reports node dist/main.js
GET /api/health -> {"status":"ok","roles":["api"],"routeGroups":["core","reports"]}
GET /api/cv/... -> 404 {"statusCode":404,"error":"Not Found","code":"ROUTE_NOT_SERVED",...}
```

**Acceptance:**
- `default roles run api, worker and scheduler`
- `worker-only process registers no API routes and answers health`
- `route outside the enabled groups returns 404 ROUTE_NOT_SERVED`
- `every registered route belongs to exactly one group`
- `invalid BANYAN_ROLES fails boot`

**Out of scope:** splitting the database.

---

### Task 2: `JobQueue` with `bullmq`, `sqs` and `inline` drivers

**Goal:** Producers and consumers never import BullMQ or SQS directly.

**Files:**
- `apps/api/src/jobs/job-queue.ts`: create; interface, `JOB_QUEUE` token, `@JobHandler`.
- `apps/api/src/jobs/drivers/bullmq.driver.ts`, `sqs.driver.ts`, `inline.driver.ts`: create.
- `apps/api/src/jobs/jobs.module.ts`: create; global; picks the driver from `QUEUE_DRIVER`; moves `redisConnection()` here.
- `apps/api/src/recruitment/recruitment.module.ts`, `offers.controller.ts`, `offer-delivery.processor.ts`: modify.
- `apps/api/src/payroll/payroll.module.ts`, `payroll.runner.ts`, `hr/payroll.controller.ts`, `payroll/payslip-password.processor.ts`: modify.
- `eslint.config.mjs`: modify; `bullmq` and `@aws-sdk/client-sqs` allowed only in `src/jobs/drivers/**`.

**Contracts:**
```ts
export const JOB_QUEUE = Symbol('JOB_QUEUE');
export interface EnqueueOptions { delayMs?: number; attempts?: number; backoffMs?: number; jobId?: string }
export interface JobQueue {
  enqueue<T extends object>(jobName: string, data: T, options?: EnqueueOptions): Promise<void>;
  // adds tenantId from the current tenant context (Spec 01 Task 6); throws if there is none in multi mode
}
export function JobHandler(jobName: string): MethodDecorator;
// handler signature: (data: T & TenantJobData, meta: { attempt: number; jobId: string }) => Promise<void>
// the jobs module runs it inside runInTenant(data.tenantId)
```
Drivers:

| Driver | `enqueue` | Consuming | Limits |
|---|---|---|---|
| `bullmq` | BullMQ queue named after the job | BullMQ `Worker` per job name, started only when the `worker` role is on | needs `REDIS_URL` |
| `sqs` | `SendMessage` to `SQS_QUEUE_URL`, body `{ jobName, data, attempt }` | records arrive at `/internal/events` (Task 4); failures go back through SQS redrive; the dead-letter queue is set in Terraform | `delayMs` at most 900000 (15 min) else error at enqueue; body at most 256 KB |
| `inline` | runs the handler right after the current request finishes (`setImmediate`), in-process, with the same retries | | no durability, for tests and tiny installs only |

**Behavior & edge cases:**
- `BANYAN_ROLES=api` with `bullmq` -> enqueues, never consumes.
- Handler throws on attempt 1 of 3 -> retried after `backoffMs`; after the last attempt it is logged and (bullmq) kept as failed or (sqs) moved to the dead-letter queue.
- Unknown `jobName` reaching a consumer -> logged, acknowledged (not retried forever).
- `sqs` driver with `delayMs: 3600000` -> error at enqueue: `SQS delay above 15 minutes is not supported`.

**Worked example:** `offers.controller.ts` today calls `this.queue.add('deliver', { offerId })`. After: `this.jobs.enqueue('offer-delivery', { offerId }, { attempts: 3, backoffMs: 30000 })`. On Lambda that becomes one SQS message `{"jobName":"offer-delivery","data":{"offerId":"o1","tenantId":"7f3c..."},"attempt":1}`.

**Acceptance:**
- `each driver delivers a job to its handler inside the right tenant` (one shared test suite run per driver; SQS against LocalStack)
- `api-only role does not consume with bullmq`
- `failed job is retried up to attempts`
- `sqs driver rejects delays above 15 minutes`
- `lint fails on a bullmq import outside the drivers`

**Out of scope:** Cloudflare Queues driver (follow-up; Containers use BullMQ with external Redis).

---

### Task 3: `@ScheduledJob` registry, run claims and the manifest

**Goal:** Cron jobs are declared once and run on any trigger, never twice for the same slot.

**Files:**
- `apps/api/src/jobs/scheduled-job.ts`: create; decorator and registry.
- `apps/api/src/jobs/scheduler.service.ts`: create; drivers `in-process` and `external`.
- `apps/api/src/jobs/job-run-claim.ts`: create.
- `apps/api/src/db/schema/tenancy.ts`, `apps/api/src/db/migrations/0083_scheduled_job_runs.sql`, `meta/_journal.json`: create the platform table (ends with `REVOKE ALL ... FROM banyan_app`).
- The 4 files with `@Cron` today: modify; `@Cron` becomes `@ScheduledJob`, `ENABLE_CRON` is removed (replaced by the `scheduler` role).
- `apps/api/src/cron/cron.controller.ts`: modify; one generic route.
- `apps/api/scripts/jobs-manifest.ts` and `package.json` script `jobs:manifest`: create.

**Contracts:**
```ts
export interface ScheduledJobOptions {
  name: string;                // kebab-case, unique
  cron: string;                // 5-field cron, evaluated in UTC
  scope: 'per-tenant' | 'global';   // per-tenant runs through forEachTenant (Spec 01 Task 6)
  timeoutMs?: number;          // default 600000
}
export function ScheduledJob(options: ScheduledJobOptions): MethodDecorator;

// scheduled_job_runs (platform table)
//   job_name text, slot_start timestamptz, started_at, finished_at, status ('RUNNING'|'OK'|'FAILED'), error text
//   PRIMARY KEY (job_name, slot_start)
export function claimRun(jobName: string, slotStart: Date): Promise<boolean>;
// INSERT ... ON CONFLICT DO NOTHING RETURNING; false = someone else has this slot
// slotStart = the cron time the run belongs to (rounded down), not "now"

// scheduler.service.ts
runJob(name: string, slotStart?: Date): Promise<'RAN' | 'SKIPPED_DUPLICATE' | 'UNKNOWN_JOB'>;
```
- `in-process` driver: when the `scheduler` role is on, registers each job with `@nestjs/schedule`'s `SchedulerRegistry`; each tick calls `runJob`.
- `external` driver: registers nothing. Triggers call `POST /api/cron/:name` (guarded by `CronAuthGuard`, body `{ slotStart? }`) or send an event to `/internal/events` (Task 4).
- `jobs:manifest` prints `[{ "name": "approver-digest", "cron": "0 9 * * *", "scope": "per-tenant", "timeoutMs": 600000 }, ...]` from the registry, without a database connection. Terraform reads this file (Task 8).
- Times: all 7 jobs keep their current schedules, now explicitly UTC. Today they run in server time, so check the hours against your current server timezone before merging.

**Behavior & edge cases:**
- 3 scheduler replicas, all fire `approver-digest` at 09:00 -> one runs, two return `SKIPPED_DUPLICATE`.
- EventBridge delivers the same scheduled event twice -> second is `SKIPPED_DUPLICATE`.
- Job throws -> row `FAILED` with the error; the next slot runs normally.
- `POST /api/cron/unknown` -> 404 `{ code: "UNKNOWN_JOB" }`.
- A run still `RUNNING` after `timeoutMs` is marked `FAILED` by the next run of the same job.

**Worked example:**
```
@ScheduledJob({ name: 'approver-digest', cron: '0 9 * * *', scope: 'per-tenant' })
async runApproverDigest(tenantId: string) { await this.approverDigest.run(); }

EventBridge at 2027-01-04T09:00:00Z -> runJob('approver-digest', 2027-01-04T09:00Z)
-> claimRun true -> forEachTenant(...) -> row status OK
second delivery -> claimRun false -> SKIPPED_DUPLICATE
```

**Acceptance:**
- `two schedulers firing the same slot run the job once`
- `per-tenant job runs once per active tenant`
- `failed run is recorded and the next slot still runs`
- `jobs:manifest lists all 7 jobs without a database`
- `external driver registers no timers`
- `POST /api/cron/:name runs the job and rejects unknown names`

**Out of scope:** running at each tenant's local time (Spec 01 follow-up).

---

### Task 4: Lambda support through the Web Adapter

**Goal:** The unchanged server runs on Lambda for HTTP, queue and cron events.

**Files:**
- `apps/api/Dockerfile`: modify; add a `lambda` stage that copies the AWS Lambda Web Adapter extension into `/opt/extensions/` (pinned version). Same `CMD`.
- `apps/api/src/jobs/internal-events.controller.ts`: create; `POST /internal/events`.
- `apps/api/src/bootstrap/lambda.ts`: create; `lambdaEventsEnabled()`.

**Contracts:**
- Lambda env: `AWS_LWA_PORT=3000`, `AWS_LWA_READINESS_CHECK_PATH=/api/health`, `AWS_LWA_INVOKE_MODE=response_stream` (HTTP function, needed for SSE), `AWS_LWA_PASS_THROUGH_PATH=/internal/events` (event function), `LAMBDA_EVENTS_ENABLED=true` (event function).
- `/internal/events` exists only when `LAMBDA_EVENTS_ENABLED=true`, and accepts only requests from `127.0.0.1` (LWA runs inside the same sandbox). Anything else -> 404.
- Body is the raw Lambda event:
  - SQS (`Records[].eventSource == "aws:sqs"`): run each record's `jobName` handler. Reply `{ "batchItemFailures": [{ "itemIdentifier": "<messageId>" }] }` for failed records, so only those are retried (the event source mapping enables `ReportBatchItemFailures`).
  - Scheduler (`{ "banyanJob": "<name>", "slotStart": "<ISO>" }`, set as the EventBridge Scheduler input in Terraform): `runJob(name, slotStart)`.
  - Anything else -> 400, logged.
- HTTP function: Function URL with `InvokeMode: RESPONSE_STREAM`, not API Gateway (API Gateway cuts responses at 29 s and does not stream).
- Pool: Lambda env sets `PG_POOL_MAX=2`; `DATABASE_URL` points at RDS Proxy.

**Behavior & edge cases:**
- Cold start -> LWA waits for `/api/health` before passing the first request.
- SSE CV scan on the HTTP function -> events stream to the browser as on a VPS.
- SQS batch of 10 with 1 failure -> 1 entry in `batchItemFailures`, 9 deleted.
- `curl -X POST https://<function-url>/internal/events` from outside -> 404.

**Worked example:**
```
EventBridge Scheduler -> event function input {"banyanJob":"finance-digest","slotStart":"2027-01-04T08:00:00Z"}
LWA -> POST http://127.0.0.1:3000/internal/events  -> runJob('finance-digest', ...) -> 200 {"result":"RAN"}
```

**Acceptance:**
- `internal events route is absent unless LAMBDA_EVENTS_ENABLED`
- `internal events route rejects non-loopback callers`
- `SQS batch returns only failed message ids`
- `scheduler event runs the named job`
- `lambda image starts and answers health under the LWA readiness check` (CI, `aws-lambda-rie`)

**Out of scope:** provisioned concurrency tuning.

---

### Task 5: Runtime config, storage, cache and pools

**Goal:** Every environment difference is an env var, checked at boot.

**Files:**
- `apps/api/src/config/runtime.config.ts`: create.
- `apps/api/src/common/s3-client.service.ts`: modify; `S3_ENDPOINT`, `S3_FORCE_PATH_STYLE`, `S3_REGION`.
- `apps/api/src/app.module.ts`: modify; throttler storage from `CACHE_DRIVER`.
- `apps/api/src/main.ts`: modify; SIGTERM drains (stop accepting, finish in-flight requests and jobs up to 25 s).
- `.env.example`: modify; every variable below, grouped by target.

**Contracts:**
```ts
export interface RuntimeConfig {
  roles: ReadonlySet<Role>;
  apiRouteGroups: ReadonlySet<RouteGroup>;
  queueDriver: 'bullmq' | 'sqs' | 'inline';
  schedulerDriver: 'in-process' | 'external';
  cacheDriver: 'memory' | 'redis';
  lambdaEvents: boolean;
}
export function loadRuntimeConfig(env: NodeJS.ProcessEnv): RuntimeConfig;   // pure, unit-tested
```
Boot errors (message names the variable):
- `QUEUE_DRIVER=bullmq` or `CACHE_DRIVER=redis` without `REDIS_URL`.
- `QUEUE_DRIVER=sqs` without `SQS_QUEUE_URL`.
- `LAMBDA_EVENTS_ENABLED=true` with `SCHEDULER_DRIVER=in-process` (timers do not survive Lambda freezes).
- `TENANCY_MODE=multi` with `CACHE_DRIVER=memory` and more than one API instance is allowed but logs a warning (rate limits become per instance).
- `QUEUE_DRIVER=inline` with `NODE_ENV=production` and `TENANCY_MODE=multi` -> error.

Storage works with AWS S3, Cloudflare R2 (`S3_ENDPOINT=https://<account>.r2.cloudflarestorage.com`, `S3_REGION=auto`) and MinIO (`S3_FORCE_PATH_STYLE=true`).

**Behavior & edge cases:**
- No env at all -> today's defaults (`bullmq`, `in-process`, `memory`) and the same errors as today if Redis is missing.
- SIGTERM during an SSE stream -> the stream gets up to 25 s to finish, then closes.

**Worked example:** `loadRuntimeConfig({ QUEUE_DRIVER: 'sqs' })` -> throws `QUEUE_DRIVER=sqs needs SQS_QUEUE_URL`.

**Acceptance:**
- `each invalid combination fails boot with the variable name`
- `R2 and MinIO settings produce a working client` (MinIO in CI)
- `SIGTERM lets in-flight requests finish`

---

### Task 6: Images and Docker Compose

**Goal:** A VPS owner runs Banyan with one command.

**Files:**
- `apps/api/Dockerfile`: modify; stages `runtime` (default) and `lambda` (Task 4); multi-arch `linux/amd64,linux/arm64`.
- `apps/web/Dockerfile`: unchanged (nginx static).
- `deploy/compose/compose.yml`: create; postgres, redis, api (monolith), web, optional minio; a one-shot `migrate` service that the api waits for.
- `deploy/compose/compose.services.yml`: create; override that splits api, worker and scheduler into 3 services from the same image.
- `deploy/compose/README.md`: create.
- `.github/workflows/release.yml`: create; on tag, build and push both images and the `lambda` variant to GHCR.

**Contracts:** image tags `ghcr.io/<owner>/banyan-api:<version>`, `...-lambda`, `ghcr.io/<owner>/banyan-web:<version>`. `compose.yml` reads only `.env`.

**Behavior & edge cases:**
- `docker compose up -d` on a fresh VPS -> migrations run once, app on port 80.
- `docker compose -f compose.yml -f compose.services.yml up -d` -> 3 api-image containers with different `BANYAN_ROLES`, same behavior.

**Worked example:**
```
cp deploy/compose/.env.example deploy/compose/.env   # set secrets
docker compose -f deploy/compose/compose.yml up -d
curl http://localhost/api/health -> {"status":"ok","roles":["api","worker","scheduler"],...}
```

**Acceptance:**
- `compose stack boots and passes health in CI`
- `services override boots 3 roles and a queued job is consumed`
- `images build for amd64 and arm64`

---

### Task 7: Helm chart

**Goal:** Kubernetes users deploy monolith or services from values only.

**Files:** `deploy/helm/banyan/` (Chart, values, templates for api, worker, scheduler, web, migrate Job, Ingress, HPA, PodDisruptionBudget), `deploy/helm/README.md`.

**Contracts:**
```yaml
mode: monolith            # or services
services:
  api:       { replicas: 2, routeGroups: [] }          # [] = all
  apiExtra:  []           # e.g. [{ name: payroll, routeGroups: [payroll], replicas: 1 }]
  worker:    { replicas: 1 }
  scheduler: { replicas: 1 }   # more is safe (Task 3 claims)
externalDatabaseUrlSecret: banyan-db
externalRedisUrlSecret: banyan-redis
```
`mode: services` with `apiExtra` creates one Deployment per entry and Ingress paths from `ROUTE_GROUPS` prefixes (exported to `deploy/helm/banyan/route-groups.json` by `pnpm routes:manifest`).

**Acceptance:**
- `helm template renders monolith and services modes` (snapshot test)
- `kind cluster install passes health` (CI, services mode)

---

### Task 8: Terraform modules (OpenTofu-compatible)

**Goal:** Reusable modules and working examples for AWS and Cloudflare.

**Files:**
```
deploy/terraform/
  modules/
    aws-network/                 VPC, subnets, NAT (optional), security groups
    aws-rds/                     Postgres + RDS Proxy, secrets in Secrets Manager
    aws-redis/                   ElastiCache (ECS example only)
    aws-storage/                 S3 bucket, encryption, lifecycle
    aws-lambda-app/              HTTP function (Function URL, streaming), event function, SQS + DLQ,
                                 event source mapping (ReportBatchItemFailures),
                                 EventBridge Scheduler entries from jobs-manifest.json
    aws-ecs-app/                 cluster, services per role, ALB with path rules per route group
    aws-web-static/              S3 + CloudFront, /api/* origin -> function URL or ALB
    cloudflare-web/              Pages project, custom domain
    cloudflare-api-container/    Container app, R2 bucket, DNS, Cron Trigger worker
  examples/
    aws-lambda/                  network + rds + storage + lambda-app + web-static
    aws-ecs-services/            network + rds + redis + storage + ecs-app + web-static
    cloudflare/                  cloudflare-web + cloudflare-api-container (+ external Postgres and Redis URLs)
  README.md
```

**Contracts:**
- `required_version = ">= 1.6"`; works on `terraform` and `tofu`. No HCP Terraform-only features (no `cloud {}` block).
- Every example: `backend "s3"` with `use_lockfile = true`, `variables.tf` with descriptions, `outputs.tf` with the app URL.
- Image is an input (`api_image = "ghcr.io/<owner>/banyan-api:1.4.0-lambda"`). Terraform never builds images.
- Schedules: `aws-lambda-app` takes `jobs_manifest_path`, does `jsondecode(file(var.jobs_manifest_path))`, and creates one `aws_scheduler_schedule` per job with input `{"banyanJob": name, "slotStart": "<aws.scheduler.scheduled-time>"}` and `schedule_expression_timezone = "UTC"`.
- Cloudflare Cron: the module deploys a small glue Worker (`deploy/terraform/modules/cloudflare-api-container/cron-worker.js`, about 30 lines, not app code) with one Cron Trigger per manifest entry; it calls `POST https://<api>/api/cron/<name>` with the `CRON_SECRET` header.
- Secrets (DB password, JWT keys, Stripe) are created empty in Secrets Manager / Cloudflare secrets and filled by the operator, never put in `.tfvars`.
- If the Cloudflare provider does not yet support Containers when this is implemented, `cloudflare-api-container` provisions R2, DNS and the Cron Worker, and the README gives the `wrangler deploy` step for the container. The implementer checks this first and notes it in the module README.

**Behavior & edge cases:**
- Add a new `@ScheduledJob`, regenerate the manifest, `tofu apply` -> one new schedule, nothing else changes.
- `tofu destroy` on an example -> everything gone except the S3 state bucket and RDS final snapshot.

**Worked example:**
```
pnpm --filter @hr/api jobs:manifest > deploy/terraform/examples/aws-lambda/jobs-manifest.json
cd deploy/terraform/examples/aws-lambda
tofu init && tofu apply -var api_image=ghcr.io/<owner>/banyan-api:1.4.0-lambda -var domain=hr.example.com
-> 7 aws_scheduler_schedule, 2 aws_lambda_function, 1 aws_sqs_queue (+ DLQ), RDS + proxy
output app_url = "https://hr.example.com"
```

**Acceptance:**
- `terraform validate and tofu validate pass for every module and example` (CI)
- `tflint and checkov pass with no high findings` (CI)
- `aws-lambda example plans with 7 schedules from the manifest` (CI `plan` with mocked credentials)
- One manual apply of `aws-lambda` and `cloudflare` in a sandbox account before the first release, results noted in the README.

**Out of scope:** GCP and Azure modules; your own production environment (lives in a private repo that calls these modules).

---

### Task 9: CI runtime matrix

**Goal:** CI fails if any supported target stops booting.

**Files:** `.github/workflows/runtime-matrix.yml`: create.

**Contracts:** jobs, each on the built image:

| Job | Setup | Check |
|---|---|---|
| monolith | compose (postgres, redis) | health; enqueue a job and see it consumed; trigger a cron job over HTTP |
| services | compose + services override | same, with 3 containers |
| lambda | `aws-lambda-rie` + LocalStack SQS | health through LWA; SQS batch with one failing record; scheduler event |
| inline | `QUEUE_DRIVER=inline` single container | job consumed without Redis |
| route-groups | `BANYAN_API_MODULES=payroll` | payroll route 200, core route 404 |
| iac | terraform + tofu | validate, tflint, checkov, plan of the aws-lambda example |

**Acceptance:** `runtime-matrix workflow is required on main`.

---

## Rollout

0. Phase 0 (cheap demo on one VPS), about 1 to 2 days.
1. Tasks 1, 2, 3, 5 (code), behind defaults that equal today's behavior. Existing tests must pass unchanged.
2. Task 6 (Compose) and Task 9 (matrix, without the lambda and iac jobs).
3. Task 4 (Lambda), then Tasks 7 and 8, then the full matrix.

## Open questions

- Q1: Resolved 2026-12-07: a single-VPS Compose demo first (Phase 0). Proposal for after the demo: AWS Lambda, Cloudflare (Pages + Containers), then Helm and ECS.
- Q2: Current server timezone of existing installs, so the 7 cron schedules can be converted to UTC without shifting.
- Q3: Container registry: GHCR (free for public images) or also Docker Hub?
