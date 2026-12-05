/**
 * Integration tests for the candidate-lifecycle controller (HR-18 slice 3):
 * - POST /admin/candidates/:id/move-to-interviewing
 * - POST /admin/candidates/:id/rounds
 * - GET  /admin/recruitment/eligible-interviewers
 *
 * Verifies the precondition matrix that pure DTO tests can't reach:
 * stage transitions, transactional sequence snapshot, archived-template
 * rejection, role-eligibility filter, and the same-person 409 + force override.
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
import { resetCandidateState, resetRoundTemplates } from '@test/db-fixtures';
import { DB, type Db } from '@/db/db.module';
import {
  candidates,
  candidateEvents,
  interviewInterviewers,
  roundTypeTemplates,
} from '@/db/schema';

const BASE = '/admin/candidates';

interface UserRow {
  id: string;
  email: string;
  role: string;
}

async function userByRole(db: Db, role: string): Promise<UserRow> {
  const res = await db.execute(sql`SELECT id, email, role FROM users WHERE role = ${role} LIMIT 1`);
  return res.rows[0] as UserRow;
}

async function seedCandidate(db: Db, overrides: Partial<typeof candidates.$inferInsert> = {}) {
  const [row] = await db
    .insert(candidates)
    .values({
      fullName: overrides.fullName ?? 'Test Candidate',
      email: overrides.email ?? `candidate-${Math.random().toString(36).slice(2)}@example.com`,
      positionApplied: overrides.positionApplied ?? 'Engineer',
      stage: overrides.stage ?? 'new',
      ...overrides,
    })
    .returning();
  return row!;
}

async function seedTemplate(
  db: Db,
  createdByUserId: string,
  overrides: Partial<typeof roundTypeTemplates.$inferInsert> = {},
) {
  const [row] = await db
    .insert(roundTypeTemplates)
    .values({
      name: overrides.name ?? `Template ${Math.random().toString(36).slice(2)}`,
      description: overrides.description ?? null,
      expectedMinutes: overrides.expectedMinutes ?? 45,
      createdByUserId,
      archivedAt: overrides.archivedAt ?? null,
    })
    .returning();
  return row!;
}

describe('candidate-lifecycle integration', () => {
  let container: ContainerHandle;
  let integration: IntegrationApp;
  let db: Db;

  beforeAll(async () => {
    process.env.RECRUITMENT_LIFECYCLE_V2 = 'true';
    container = await startPostgresContainer();
    integration = await bootIntegrationApp(container);
    db = integration.app.get<Db>(DB);
    // Pre-seed all fixture users so role lookups don't depend on test order.
    for (const role of [
      'employee',
      'manager',
      'hr',
      'director',
      'system_admin',
      'finance',
      'interviewer',
    ] as const) {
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
    await resetRoundTemplates(db);
  });

  // ─── move-to-interviewing ──────────────────────────────────────────────────

  it('moves a candidate from new to interviewing with a snapshot', async () => {
    const token = await loginAs(integration, 'hr');
    const hr = await userByRole(db, 'hr');
    const candidate = await seedCandidate(db);
    const tpl1 = await seedTemplate(db, hr.id, { name: 'Tech Screen' });
    const tpl2 = await seedTemplate(db, hr.id, { name: 'Onsite' });

    const response = await request(integration.app.getHttpServer())
      .post(`${BASE}/${candidate.id}/move-to-interviewing`)
      .set('Authorization', `Bearer ${token}`)
      .send({ templateIds: [tpl1.id, tpl2.id] });

    expect(response.status).toBe(201);
    expect(response.body.candidate.stage).toBe('interviewing');
    expect(response.body.sequence).toHaveLength(2);
    expect(response.body.sequence[0].position).toBe(1);
    expect(response.body.sequence[0].templateName).toBe(tpl1.name);
    expect(response.body.sequence[1].position).toBe(2);

    const events = await db
      .select()
      .from(candidateEvents)
      .where(eq(candidateEvents.candidateId, candidate.id));
    expect(
      events.some((e) => e.eventType === 'moved_to_interviewing' && e.toStage === 'interviewing'),
    ).toBe(true);
  });

  it('rejects move-to-interviewing when candidate is not in new stage', async () => {
    const token = await loginAs(integration, 'hr');
    const hr = await userByRole(db, 'hr');
    const candidate = await seedCandidate(db, { stage: 'interviewing' });
    const tpl = await seedTemplate(db, hr.id);

    const response = await request(integration.app.getHttpServer())
      .post(`${BASE}/${candidate.id}/move-to-interviewing`)
      .set('Authorization', `Bearer ${token}`)
      .send({ templateIds: [tpl.id] });

    expect(response.status).toBe(409);
  });

  it('rejects move when a templateId is archived', async () => {
    const token = await loginAs(integration, 'hr');
    const hr = await userByRole(db, 'hr');
    const candidate = await seedCandidate(db);
    const tpl = await seedTemplate(db, hr.id, { archivedAt: new Date() });

    const response = await request(integration.app.getHttpServer())
      .post(`${BASE}/${candidate.id}/move-to-interviewing`)
      .set('Authorization', `Bearer ${token}`)
      .send({ templateIds: [tpl.id] });

    expect(response.status).toBe(400);
    expect(response.body.message).toContain('archived');
  });

  it('rejects duplicate templateIds in the same move', async () => {
    const token = await loginAs(integration, 'hr');
    const hr = await userByRole(db, 'hr');
    const candidate = await seedCandidate(db);
    const tpl = await seedTemplate(db, hr.id);

    const response = await request(integration.app.getHttpServer())
      .post(`${BASE}/${candidate.id}/move-to-interviewing`)
      .set('Authorization', `Bearer ${token}`)
      .send({ templateIds: [tpl.id, tpl.id] });

    expect(response.status).toBe(400);
  });

  // ─── schedule round ───────────────────────────────────────────────────────

  it('schedules a round when interviewer roles are eligible', async () => {
    const hrToken = await loginAs(integration, 'hr');
    const hr = await userByRole(db, 'hr');
    const manager = await userByRole(db, 'manager');
    const candidate = await seedCandidate(db, { stage: 'interviewing' });

    const response = await request(integration.app.getHttpServer())
      .post(`${BASE}/${candidate.id}/rounds`)
      .set('Authorization', `Bearer ${hrToken}`)
      .send({
        scheduledAt: '2026-06-01T10:00:00Z',
        interviewType: 'video',
        interviewerUserIds: [hr.id, manager.id],
        sequencePosition: 1,
      });

    expect(response.status).toBe(201);
    expect(response.body.interview.candidateId).toBe(candidate.id);
    expect(response.body.interviewerUserIds).toHaveLength(2);
    expect(response.body.interview.sequencePosition).toBe(1);

    const panel = await db
      .select()
      .from(interviewInterviewers)
      .where(eq(interviewInterviewers.interviewId, response.body.interview.id));
    expect(panel).toHaveLength(2);

    const events = await db
      .select()
      .from(candidateEvents)
      .where(eq(candidateEvents.candidateId, candidate.id));
    expect(events.some((e) => e.eventType === 'round_scheduled')).toBe(true);
  });

  it('rejects scheduling a round when candidate is not interviewing', async () => {
    const token = await loginAs(integration, 'hr');
    const hr = await userByRole(db, 'hr');
    const candidate = await seedCandidate(db, { stage: 'new' });

    const response = await request(integration.app.getHttpServer())
      .post(`${BASE}/${candidate.id}/rounds`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        scheduledAt: '2026-06-01T10:00:00Z',
        interviewType: 'phone',
        interviewerUserIds: [hr.id],
      });

    expect(response.status).toBe(409);
  });

  it('rejects scheduling when an interviewer has an ineligible role', async () => {
    const token = await loginAs(integration, 'hr');
    const employee = await userByRole(db, 'employee');
    const candidate = await seedCandidate(db, { stage: 'interviewing' });

    const response = await request(integration.app.getHttpServer())
      .post(`${BASE}/${candidate.id}/rounds`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        scheduledAt: '2026-06-01T10:00:00Z',
        interviewType: 'phone',
        interviewerUserIds: [employee.id],
      });

    expect(response.status).toBe(400);
    expect(response.body.message).toContain('not interviewer-eligible');
  });

  it('blocks same-person panel match without force, allows with force', async () => {
    const token = await loginAs(integration, 'hr');
    const hr = await userByRole(db, 'hr');
    const candidate = await seedCandidate(db, {
      stage: 'interviewing',
      email: hr.email.toUpperCase(),
    });

    const blocked = await request(integration.app.getHttpServer())
      .post(`${BASE}/${candidate.id}/rounds`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        scheduledAt: '2026-06-01T10:00:00Z',
        interviewType: 'phone',
        interviewerUserIds: [hr.id],
      });
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('RECRUIT_INTERVIEWER_IS_CANDIDATE');
    expect(blocked.body.field).toBe('interviewerUserIds');
    expect(blocked.body.params?.overridable).toBe(true);

    const forced = await request(integration.app.getHttpServer())
      .post(`${BASE}/${candidate.id}/rounds`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        scheduledAt: '2026-06-01T11:00:00Z',
        interviewType: 'phone',
        interviewerUserIds: [hr.id],
        force: true,
      });
    expect(forced.status).toBe(201);
  });

  // ─── eligible-interviewers ───────────────────────────────────────────────

  it('lists only users with eligible roles', async () => {
    const token = await loginAs(integration, 'hr');

    const response = await request(integration.app.getHttpServer())
      .get('/admin/recruitment/eligible-interviewers')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    const roles = (response.body.interviewers as Array<{ role: string }>).map((r) => r.role);
    expect(roles).not.toContain('employee');
    expect(roles).not.toContain('finance');
    expect(roles.some((r) => r === 'hr')).toBe(true);
    expect(roles.some((r) => r === 'interviewer')).toBe(true);
  });

  // ─── feature-flag gating ─────────────────────────────────────────────────

  it('returns 503 on move-to-interviewing when flag is off', async () => {
    delete process.env.RECRUITMENT_LIFECYCLE_V2;
    const token = await loginAs(integration, 'hr');
    const hr = await userByRole(db, 'hr');
    const candidate = await seedCandidate(db);
    const tpl = await seedTemplate(db, hr.id);

    const response = await request(integration.app.getHttpServer())
      .post(`${BASE}/${candidate.id}/move-to-interviewing`)
      .set('Authorization', `Bearer ${token}`)
      .send({ templateIds: [tpl.id] });

    expect(response.status).toBe(503);
    process.env.RECRUITMENT_LIFECYCLE_V2 = 'true';
  });

  it('returns 503 on schedule-round when flag is off', async () => {
    delete process.env.RECRUITMENT_LIFECYCLE_V2;
    const token = await loginAs(integration, 'hr');
    const hr = await userByRole(db, 'hr');
    const candidate = await seedCandidate(db, { stage: 'interviewing' });

    const response = await request(integration.app.getHttpServer())
      .post(`${BASE}/${candidate.id}/rounds`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        scheduledAt: '2026-06-01T10:00:00Z',
        interviewType: 'phone',
        interviewerUserIds: [hr.id],
      });

    expect(response.status).toBe(503);
    process.env.RECRUITMENT_LIFECYCLE_V2 = 'true';
  });

  it('returns 503 on eligible-interviewers when flag is off', async () => {
    delete process.env.RECRUITMENT_LIFECYCLE_V2;
    const token = await loginAs(integration, 'hr');

    const response = await request(integration.app.getHttpServer())
      .get('/admin/recruitment/eligible-interviewers')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(503);
    process.env.RECRUITMENT_LIFECYCLE_V2 = 'true';
  });

  it('returns 503 on get-sequence when flag is off', async () => {
    delete process.env.RECRUITMENT_LIFECYCLE_V2;
    const token = await loginAs(integration, 'hr');
    const candidate = await seedCandidate(db);

    const response = await request(integration.app.getHttpServer())
      .get(`${BASE}/${candidate.id}/sequence`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(503);
    process.env.RECRUITMENT_LIFECYCLE_V2 = 'true';
  });

  it('returns 503 on get-rounds when flag is off', async () => {
    delete process.env.RECRUITMENT_LIFECYCLE_V2;
    const token = await loginAs(integration, 'hr');
    const candidate = await seedCandidate(db);

    const response = await request(integration.app.getHttpServer())
      .get(`${BASE}/${candidate.id}/rounds`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(503);
    process.env.RECRUITMENT_LIFECYCLE_V2 = 'true';
  });
});
