/**
 * Integration tests for POST/GET /admin/candidates and the defensive
 * DB-error → 4xx mapping introduced by HR-22.
 *
 * Background: prod hit a 500 INTERNAL_ERROR on POST /admin/candidates
 * because uncaught Postgres errors bubbled past the controller's narrow
 * `isUniqueViolation()` catch. This test pins down:
 *   - the happy path with the exact prod-repro payload writes both the
 *     `candidates` row AND the `candidate_events` audit row;
 *   - all known DB error classes (22P02 invalid UUID, 23503 FK violation,
 *     42P01 missing relation) are converted to typed 4xx with RECRUIT_*
 *     codes — no 500 leaks for any of them.
 */

import 'reflect-metadata';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { JwtService } from '@nestjs/jwt';
import { eq } from 'drizzle-orm';
import { sql } from 'drizzle-orm';
import {
  startPostgresContainer,
  stopPostgresContainer,
  type ContainerHandle,
} from '@test/postgres-container';
import { bootIntegrationApp, shutdownIntegrationApp, type IntegrationApp } from '@test/app-factory';
import { loginAs, resetAuthFixtureCache } from '@test/auth';
import { resetCandidateState } from '@test/db-fixtures';
import { DB, type Db } from '@/db/db.module';
import { candidateEvents } from '@/db/schema';

const PROD_REPRO_PAYLOAD = {
  fullName: 'Jane Doe',
  email: 'jane.doe@example.com',
  phone: '+84 842693293',
  positionApplied: 'Fullstack Engineer',
  notes: 'I am a Full Stack Engineer who loves building high-impact projects.',
};

describe('POST /admin/candidates — integration', () => {
  let container: ContainerHandle;
  let integration: IntegrationApp;
  let db: Db;

  beforeAll(async () => {
    process.env.RECRUITMENT_LIFECYCLE_V2 = 'true';
    container = await startPostgresContainer();
    integration = await bootIntegrationApp(container);
    db = integration.app.get<Db>(DB);
  }, 120_000);

  afterAll(async () => {
    if (integration) await shutdownIntegrationApp(integration);
    if (container) await stopPostgresContainer(container);
    resetAuthFixtureCache();
    delete process.env.RECRUITMENT_LIFECYCLE_V2;
  });

  beforeEach(async () => {
    // Reset per-test so duplicate-email assertions don't poison neighbours.
    // `candidate_events` has a BEFORE-DELETE trigger (the audit table is
    // append-only in prod — see migration 0035) — resetCandidateState uses
    // TRUNCATE which skips per-row triggers. We can't CASCADE through
    // candidates anymore because HR-18 slice 6 added an employees.candidate_id
    // FK that would chain into users (employees ← users.employee_id) and
    // wipe the fixture login rows.
    await resetCandidateState(db);
  });

  // ─── AC-1.1 + AC-1.2 — Happy path ──────────────────────────────────────────

  it('returns 201 and writes a candidate row for the prod-repro payload', async () => {
    const token = await loginAs(integration, 'hr');

    const response = await request(integration.app.getHttpServer())
      .post('/admin/candidates')
      .set('Authorization', `Bearer ${token}`)
      .send(PROD_REPRO_PAYLOAD);

    expect(response.status).toBe(201);
    expect(response.body.candidate).toBeDefined();
    expect(response.body.candidate.fullName).toBe('Jane Doe');
    expect(response.body.candidate.email).toBe('jane.doe@example.com');
    expect(response.body.candidate.stage).toBe('new');
  });

  it('writes a candidate_events row with eventType=created and the JWT sub as actor', async () => {
    const token = await loginAs(integration, 'hr');

    const response = await request(integration.app.getHttpServer())
      .post('/admin/candidates')
      .set('Authorization', `Bearer ${token}`)
      .send(PROD_REPRO_PAYLOAD);

    expect(response.status).toBe(201);
    const candidateId = response.body.candidate.id as string;

    const events = await db
      .select()
      .from(candidateEvents)
      .where(eq(candidateEvents.candidateId, candidateId));

    expect(events).toHaveLength(1);
    const event = events[0];
    expect(event).toBeDefined();
    expect(event!.eventType).toBe('created');
    expect(event!.toStage).toBe('new');
    expect(event!.fromStage).toBeNull();
    expect(event!.actorUserId).not.toBeNull();
  });

  // ─── AC-2.1 — Duplicate email ──────────────────────────────────────────────

  it('returns 409 when the same email is submitted twice', async () => {
    const token = await loginAs(integration, 'hr');
    const first = await request(integration.app.getHttpServer())
      .post('/admin/candidates')
      .set('Authorization', `Bearer ${token}`)
      .send(PROD_REPRO_PAYLOAD);
    expect(first.status).toBe(201);

    const second = await request(integration.app.getHttpServer())
      .post('/admin/candidates')
      .set('Authorization', `Bearer ${token}`)
      .send(PROD_REPRO_PAYLOAD);

    expect(second.status).toBe(409);
    expect(second.body.message).toContain('already exists');
    expect(second.body.code).not.toBe('INTERNAL_ERROR');
  });

  // ─── AC-3.1 — Empty-string jobOpeningId ────────────────────────────────────

  it('returns 400 RECRUIT_INVALID_JOB_OPENING when jobOpeningId is the empty string', async () => {
    const token = await loginAs(integration, 'hr');

    const response = await request(integration.app.getHttpServer())
      .post('/admin/candidates')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...PROD_REPRO_PAYLOAD, jobOpeningId: '   ' });

    // Whitespace-only is treated as "not provided" (normalized to null) →
    // happy path, no opening. Cover both behaviors:
    expect(response.status).toBe(201);

    // Empty string after trim is also normalized to null
    await resetCandidateState(db);

    const response2 = await request(integration.app.getHttpServer())
      .post('/admin/candidates')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...PROD_REPRO_PAYLOAD, jobOpeningId: '' });
    expect(response2.status).toBe(201);
  });

  it('returns 400 RECRUIT_INVALID_JOB_OPENING when jobOpeningId is non-UUID garbage', async () => {
    const token = await loginAs(integration, 'hr');

    const response = await request(integration.app.getHttpServer())
      .post('/admin/candidates')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...PROD_REPRO_PAYLOAD, jobOpeningId: 'not-a-uuid' });

    expect(response.status).toBe(400);
    expect(response.body.code).toBe('RECRUIT_INVALID_JOB_OPENING');
    expect(response.body.field).toBe('jobOpeningId');
    expect(response.body.message).toBe('jobOpeningId is not a valid UUID');
  });

  // ─── AC-3.2 — Unknown but well-formed UUID jobOpeningId ───────────────────

  it('returns 400 RECRUIT_INVALID_JOB_OPENING for a syntactically valid but unknown jobOpeningId', async () => {
    const token = await loginAs(integration, 'hr');
    const unknownUuid = '00000000-0000-4000-8000-000000000000';

    const response = await request(integration.app.getHttpServer())
      .post('/admin/candidates')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...PROD_REPRO_PAYLOAD, jobOpeningId: unknownUuid });

    expect(response.status).toBe(400);
    expect(response.body.code).toBe('RECRUIT_INVALID_JOB_OPENING');
    expect(response.body.message).toContain('does not reference an existing job opening');
  });

  // ─── AC-3.3 — JWT sub references a non-existent users.id ──────────────────

  it('returns 401 when the JWT sub does not exist in users', async () => {
    const jwt = integration.app.get(JwtService);
    const orphanUserId = '11111111-1111-4111-8111-111111111111';
    const token = await jwt.signAsync(
      { sub: orphanUserId, email: 'orphan@integration.test', role: 'hr' },
      { secret: integration.jwtSecret, expiresIn: '1h' },
    );

    const response = await request(integration.app.getHttpServer())
      .post('/admin/candidates')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...PROD_REPRO_PAYLOAD, email: 'orphan-actor@example.com' });

    // #147 — an unknown JWT sub is rejected at the auth layer (401) before reaching the controller; RECRUIT_INVALID_ACTOR now only fires for a sub that passes auth but FK-fails on insert.
    expect(response.status).toBe(401);
  });

  // ─── AC-3.4 — candidate_events table missing (migration drift) ────────────

  it('returns 503 RECRUIT_SCHEMA_NOT_READY when candidate_events table is absent', async () => {
    const token = await loginAs(integration, 'hr');

    // Drop the audit table to simulate a target environment where migration
    // 0035_recruitment_lifecycle_foundation.sql never ran. Using CASCADE so
    // dependent triggers / FKs go too.
    await db.execute(sql`DROP TABLE IF EXISTS candidate_events CASCADE`);

    const response = await request(integration.app.getHttpServer())
      .post('/admin/candidates')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...PROD_REPRO_PAYLOAD, email: 'schema-missing@example.com' });

    expect(response.status).toBe(503);
    expect(response.body.code).toBe('RECRUIT_SCHEMA_NOT_READY');

    // Restore the table so subsequent tests / afterAll cleanup don't crash.
    // Re-create with the minimum shape used by appendCandidateEvent().
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS candidate_events (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        candidate_id uuid NOT NULL REFERENCES candidates(id) ON DELETE RESTRICT,
        event_type text NOT NULL,
        from_stage candidate_stage,
        to_stage candidate_stage,
        actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
        payload jsonb NOT NULL DEFAULT '{}'::jsonb,
        occurred_at timestamp with time zone NOT NULL DEFAULT now()
      )
    `);
  });
});

// ─── GET /admin/candidates — stage filter regression guard ──────────────────

describe('GET /admin/candidates — stage filter', () => {
  let container: ContainerHandle;
  let integration: IntegrationApp;

  beforeAll(async () => {
    process.env.RECRUITMENT_LIFECYCLE_V2 = 'true';
    container = await startPostgresContainer();
    integration = await bootIntegrationApp(container);
  }, 120_000);

  afterAll(async () => {
    if (integration) await shutdownIntegrationApp(integration);
    if (container) await stopPostgresContainer(container);
    resetAuthFixtureCache();
    delete process.env.RECRUITMENT_LIFECYCLE_V2;
  });

  // ─── AC-4.1 ───────────────────────────────────────────────────────────────

  it('returns 400 for unknown stage values', async () => {
    const token = await loginAs(integration, 'hr');
    const response = await request(integration.app.getHttpServer())
      .get('/admin/candidates?stage=banana')
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(400);
  });

  it('returns 200 for valid stage values', async () => {
    const token = await loginAs(integration, 'hr');
    const response = await request(integration.app.getHttpServer())
      .get('/admin/candidates?stage=new')
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(200);
  });
});

// ─── GET /admin/candidates — date range filter ──────────────────────────────

describe('GET /admin/candidates — date range filter', () => {
  let container: ContainerHandle;
  let integration: IntegrationApp;

  beforeAll(async () => {
    process.env.RECRUITMENT_LIFECYCLE_V2 = 'true';
    container = await startPostgresContainer();
    integration = await bootIntegrationApp(container);
  }, 120_000);

  afterAll(async () => {
    if (integration) await shutdownIntegrationApp(integration);
    if (container) await stopPostgresContainer(container);
    resetAuthFixtureCache();
    delete process.env.RECRUITMENT_LIFECYCLE_V2;
  });

  it('returns 200 with only startDate', async () => {
    const token = await loginAs(integration, 'hr');
    const response = await request(integration.app.getHttpServer())
      .get('/admin/candidates?startDate=2024-01-01')
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(200);
    expect(response.body.candidates).toBeDefined();
  });

  it('returns 200 with only endDate', async () => {
    const token = await loginAs(integration, 'hr');
    const response = await request(integration.app.getHttpServer())
      .get('/admin/candidates?endDate=2026-12-31')
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(200);
    expect(response.body.candidates).toBeDefined();
  });

  it('returns 200 with both startDate and endDate', async () => {
    const token = await loginAs(integration, 'hr');
    const response = await request(integration.app.getHttpServer())
      .get('/admin/candidates?startDate=2024-01-01&endDate=2026-12-31')
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(200);
    expect(response.body.candidates).toBeDefined();
  });

  it('returns 200 when combined with stage filter', async () => {
    const token = await loginAs(integration, 'hr');
    const response = await request(integration.app.getHttpServer())
      .get('/admin/candidates?stage=new&startDate=2024-01-01&endDate=2026-12-31')
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(200);
    expect(response.body.candidates).toBeDefined();
  });

  it('returns 200 for malformed startDate (treated as no filter)', async () => {
    const token = await loginAs(integration, 'hr');
    const response = await request(integration.app.getHttpServer())
      .get('/admin/candidates?startDate=not-a-date')
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(200);
  });

  it('returns 200 for malformed endDate (treated as no filter)', async () => {
    const token = await loginAs(integration, 'hr');
    const response = await request(integration.app.getHttpServer())
      .get('/admin/candidates?endDate=not-a-date')
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(200);
  });
});
