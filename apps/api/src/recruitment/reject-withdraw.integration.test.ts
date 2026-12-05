/**
 * Integration tests for HR-18 slice 7 reject + withdraw.
 *
 * Covers the gate matrix:
 *   - reject: failed-round path / override-required path / no-override 409
 *   - withdraw: non-terminal stages allowed / terminal stages blocked
 *   - both: feature-flag 503, missing-reason validation, audit event present
 */
import 'reflect-metadata';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { eq, sql } from 'drizzle-orm';
import {
  startPostgresContainer,
  stopPostgresContainer,
  type ContainerHandle,
} from '@test/postgres-container';
import { bootIntegrationApp, shutdownIntegrationApp, type IntegrationApp } from '@test/app-factory';
import { loginAs, resetAuthFixtureCache } from '@test/auth';
import { resetCandidateState } from '@test/db-fixtures';
import { DB, type Db } from '@/db/db.module';
import { candidates, candidateEvents, candidateFiles, interviews } from '@/db/schema';

interface UserRow {
  id: string;
}

async function userByRole(db: Db, role: string): Promise<UserRow> {
  const res = await db.execute(sql`SELECT id FROM users WHERE role = ${role} LIMIT 1`);
  return res.rows[0] as UserRow;
}

async function seedCandidate(db: Db, stage: (typeof candidates.$inferInsert)['stage']) {
  const [row] = await db
    .insert(candidates)
    .values({
      fullName: 'Test Candidate',
      email: `cand-${Math.random().toString(36).slice(2)}@example.com`,
      positionApplied: 'Engineer',
      stage,
    })
    .returning();
  return row!;
}

async function seedInterview(
  db: Db,
  candidateId: string,
  outcome: 'pending' | 'passed' | 'failed' | 'cancelled',
  createdByUserId: string,
) {
  await db.insert(interviews).values({
    candidateId,
    scheduledAt: new Date(),
    durationMinutes: 60,
    interviewType: 'video',
    createdByUserId,
    roundOutcome: outcome,
  });
}

describe('reject + withdraw integration', () => {
  let container: ContainerHandle;
  let integration: IntegrationApp;
  let db: Db;

  beforeAll(async () => {
    process.env.RECRUITMENT_LIFECYCLE_V2 = 'true';
    container = await startPostgresContainer();
    integration = await bootIntegrationApp(container, { s3Stub: true, stubQueues: true });
    db = integration.app.get<Db>(DB);
    for (const role of ['employee', 'hr', 'system_admin'] as const) {
      await loginAs(integration, role);
    }
  }, 120_000);

  afterAll(async () => {
    if (integration) await shutdownIntegrationApp(integration);
    if (container) await stopPostgresContainer(container);
    resetAuthFixtureCache();
    delete process.env.RECRUITMENT_LIFECYCLE_V2;
  });

  beforeEach(async () => {
    await resetCandidateState(db);
  });

  // ─── reject gate matrix ───────────────────────────────────────────────

  it('rejects when any round has failed (no override needed)', async () => {
    const token = await loginAs(integration, 'hr');
    const hr = await userByRole(db, 'hr');
    const candidate = await seedCandidate(db, 'interviewing');
    await seedInterview(db, candidate.id, 'failed', hr.id);

    const response = await request(integration.app.getHttpServer())
      .post(`/admin/candidates/${candidate.id}/reject`)
      .set('Authorization', `Bearer ${token}`)
      .send({});

    expect(response.status).toBe(201);
    expect(response.body.candidate.stage).toBe('rejected');

    const events = await db
      .select()
      .from(candidateEvents)
      .where(eq(candidateEvents.candidateId, candidate.id));
    const rejectedEvent = events.find((e) => e.eventType === 'rejected');
    expect(rejectedEvent).toBeDefined();
    expect((rejectedEvent!.payload as Record<string, unknown>).hasFailedRound).toBe(true);
    expect((rejectedEvent!.payload as Record<string, unknown>).overrideReason).toBeNull();

    const files = await db
      .select()
      .from(candidateFiles)
      .where(eq(candidateFiles.candidateId, candidate.id));
    expect(files.some((f) => f.kind === 'reject_letter')).toBe(true);
  });

  it('rejects event payload carries overrideReason when no failed round', async () => {
    const token = await loginAs(integration, 'hr');
    const candidate = await seedCandidate(db, 'interviewing');

    const response = await request(integration.app.getHttpServer())
      .post(`/admin/candidates/${candidate.id}/reject`)
      .set('Authorization', `Bearer ${token}`)
      .send({ overrideReason: 'mutual decision' });
    expect(response.status).toBe(201);

    const events = await db
      .select()
      .from(candidateEvents)
      .where(eq(candidateEvents.candidateId, candidate.id));
    const rejectedEvent = events.find((e) => e.eventType === 'rejected');
    expect(rejectedEvent).toBeDefined();
    expect((rejectedEvent!.payload as Record<string, unknown>).hasFailedRound).toBe(false);
    expect((rejectedEvent!.payload as Record<string, unknown>).overrideReason).toBe(
      'mutual decision',
    );
  });

  it('denies reject when no round failed and no override provided', async () => {
    const token = await loginAs(integration, 'hr');
    const candidate = await seedCandidate(db, 'interviewing');

    const response = await request(integration.app.getHttpServer())
      .post(`/admin/candidates/${candidate.id}/reject`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(response.status).toBe(409);
    expect(response.body.code).toBe('RECRUIT_REJECT_NEEDS_OVERRIDE');
  });

  it('denies reject from terminal stages', async () => {
    const token = await loginAs(integration, 'hr');
    for (const stage of ['hired', 'rejected', 'withdrawn'] as const) {
      const candidate = await seedCandidate(db, stage);
      const response = await request(integration.app.getHttpServer())
        .post(`/admin/candidates/${candidate.id}/reject`)
        .set('Authorization', `Bearer ${token}`)
        .send({ overrideReason: 'x' });
      expect(response.status).toBe(409);
    }
  });

  // ─── withdraw gate matrix ─────────────────────────────────────────────

  it('allows withdraw from every non-terminal stage', async () => {
    const token = await loginAs(integration, 'hr');
    const nonTerminal: Array<(typeof candidates.$inferInsert)['stage']> = [
      'new',
      'interviewing',
      'offer_sent',
      'offer_accepted',
      'offer_declined',
    ];
    for (const stage of nonTerminal) {
      const candidate = await seedCandidate(db, stage);
      const response = await request(integration.app.getHttpServer())
        .post(`/admin/candidates/${candidate.id}/withdraw`)
        .set('Authorization', `Bearer ${token}`)
        .send({ reason: 'test' });
      expect(response.status).toBe(201);
      expect(response.body.candidate.stage).toBe('withdrawn');
    }
  });

  it('denies withdraw from terminal stages', async () => {
    const token = await loginAs(integration, 'hr');
    for (const stage of ['hired', 'rejected', 'withdrawn'] as const) {
      const candidate = await seedCandidate(db, stage);
      const response = await request(integration.app.getHttpServer())
        .post(`/admin/candidates/${candidate.id}/withdraw`)
        .set('Authorization', `Bearer ${token}`)
        .send({ reason: 'test' });
      expect(response.status).toBe(409);
    }
  });

  it('rejects withdraw without a reason', async () => {
    const token = await loginAs(integration, 'hr');
    const candidate = await seedCandidate(db, 'new');

    const response = await request(integration.app.getHttpServer())
      .post(`/admin/candidates/${candidate.id}/withdraw`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: '' });
    expect(response.status).toBe(400);
  });

  // ─── permission + feature flag ────────────────────────────────────────

  it('returns 403 for non-HR/admin roles', async () => {
    const token = await loginAs(integration, 'employee');
    const candidate = await seedCandidate(db, 'new');
    const response = await request(integration.app.getHttpServer())
      .post(`/admin/candidates/${candidate.id}/withdraw`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'x' });
    expect(response.status).toBe(403);
  });

  it('employee cannot reject a candidate', async () => {
    const token = await loginAs(integration, 'employee');
    const candidate = await seedCandidate(db, 'interviewing');
    const response = await request(integration.app.getHttpServer())
      .post(`/admin/candidates/${candidate.id}/reject`)
      .set('Authorization', `Bearer ${token}`)
      .send({ overrideReason: 'test' });
    expect(response.status).toBe(403);
  });

  it('withdraw event payload carries reason per stage', async () => {
    const token = await loginAs(integration, 'hr');
    for (const stage of ['new', 'offer_declined'] as const) {
      const candidate = await seedCandidate(db, stage);
      await request(integration.app.getHttpServer())
        .post(`/admin/candidates/${candidate.id}/withdraw`)
        .set('Authorization', `Bearer ${token}`)
        .send({ reason: `reason-for-${stage}` });

      const events = await db
        .select()
        .from(candidateEvents)
        .where(eq(candidateEvents.candidateId, candidate.id));
      const withdrawnEvent = events.find((e) => e.eventType === 'withdrawn');
      expect(withdrawnEvent).toBeDefined();
      expect((withdrawnEvent!.payload as Record<string, unknown>).reason).toBe(
        `reason-for-${stage}`,
      );
    }
  });

  it('rejects reject payloads with unknown fields', async () => {
    const token = await loginAs(integration, 'hr');
    const candidate = await seedCandidate(db, 'interviewing');

    const response = await request(integration.app.getHttpServer())
      .post(`/admin/candidates/${candidate.id}/reject`)
      .set('Authorization', `Bearer ${token}`)
      .send({ overrideReason: 'override', unknownField: 'should-be-rejected' });

    expect(response.status).toBe(400);
    expect(response.body.message).toBeDefined();
  });

  it('rejects withdraw payloads with unknown fields', async () => {
    const token = await loginAs(integration, 'hr');
    const candidate = await seedCandidate(db, 'new');

    const response = await request(integration.app.getHttpServer())
      .post(`/admin/candidates/${candidate.id}/withdraw`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'test', extraJunk: 123 });

    expect(response.status).toBe(400);
    expect(response.body.message).toBeDefined();
  });

  it('returns 503 with the feature flag disabled', async () => {
    delete process.env.RECRUITMENT_LIFECYCLE_V2;
    try {
      const token = await loginAs(integration, 'hr');
      const candidate = await seedCandidate(db, 'new');
      const response = await request(integration.app.getHttpServer())
        .post(`/admin/candidates/${candidate.id}/withdraw`)
        .set('Authorization', `Bearer ${token}`)
        .send({ reason: 'x' });
      expect(response.status).toBe(503);
    } finally {
      process.env.RECRUITMENT_LIFECYCLE_V2 = 'true';
    }
  });
});
