/**
 * Integration tests for HR-18 slice 4 round actions:
 * - POST /admin/interviews/:id/excuse
 * - POST /admin/interviews/:id/outcome   (precondition matrix)
 * - POST /admin/interviews/:id/cancel
 *
 * Also exercises the panel-membership rule on the feedback endpoint:
 * non-panel users get 403; excused users get 403; assigned non-excused
 * panel members can submit.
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
import {
  candidates,
  interviews,
  interviewInterviewers,
  interviewFeedback,
  candidateEvents,
} from '@/db/schema';

interface UserRow {
  id: string;
  email: string;
  role: string;
}

async function userByRole(db: Db, role: string): Promise<UserRow> {
  const res = await db.execute(sql`SELECT id, email, role FROM users WHERE role = ${role} LIMIT 1`);
  return res.rows[0] as UserRow;
}

async function seedInterview(
  db: Db,
  panel: string[],
  createdByUserId: string,
): Promise<{ candidateId: string; interviewId: string }> {
  const [candidate] = await db
    .insert(candidates)
    .values({
      fullName: 'Test Candidate',
      email: `candidate-${Math.random().toString(36).slice(2)}@example.com`,
      positionApplied: 'Engineer',
      stage: 'interviewing',
    })
    .returning();
  const [interview] = await db
    .insert(interviews)
    .values({
      candidateId: candidate!.id,
      scheduledAt: new Date('2026-06-01T10:00:00Z'),
      durationMinutes: 60,
      interviewType: 'video',
      createdByUserId,
    })
    .returning();
  for (const userId of panel) {
    await db.insert(interviewInterviewers).values({
      interviewId: interview!.id,
      userId,
    });
  }
  return { candidateId: candidate!.id, interviewId: interview!.id };
}

describe('round-actions integration', () => {
  let container: ContainerHandle;
  let integration: IntegrationApp;
  let db: Db;

  beforeAll(async () => {
    process.env.RECRUITMENT_LIFECYCLE_V2 = 'true';
    container = await startPostgresContainer();
    integration = await bootIntegrationApp(container);
    db = integration.app.get<Db>(DB);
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
  });

  // ─── feedback panel-membership ─────────────────────────────────────────

  it('rejects feedback from a user not on the panel', async () => {
    const hr = await userByRole(db, 'hr');
    const interviewer = await userByRole(db, 'interviewer');
    const { interviewId } = await seedInterview(db, [hr.id], hr.id);

    const tokenForInterviewer = await loginAs(integration, 'interviewer');
    void interviewer;
    const response = await request(integration.app.getHttpServer())
      .post(`/admin/interviews/${interviewId}/feedback`)
      .set('Authorization', `Bearer ${tokenForInterviewer}`)
      .send({ rating: 4, recommendation: 'hire' });

    expect(response.status).toBe(403);
  });

  it('accepts feedback from an assigned non-excused panel member', async () => {
    const interviewer = await userByRole(db, 'interviewer');
    const hr = await userByRole(db, 'hr');
    const { interviewId, candidateId } = await seedInterview(db, [interviewer.id], hr.id);

    const tokenForInterviewer = await loginAs(integration, 'interviewer');
    const response = await request(integration.app.getHttpServer())
      .post(`/admin/interviews/${interviewId}/feedback`)
      .set('Authorization', `Bearer ${tokenForInterviewer}`)
      .send({ rating: 4, recommendation: 'hire', comments: 'strong' });

    expect(response.status).toBe(201);
    const events = await db
      .select()
      .from(candidateEvents)
      .where(eq(candidateEvents.candidateId, candidateId));
    expect(events.some((e) => e.eventType === 'feedback_submitted')).toBe(true);
  });

  it('allows assigned non-excused panel member to list feedback', async () => {
    const interviewer = await userByRole(db, 'interviewer');
    const hr = await userByRole(db, 'hr');
    const { interviewId } = await seedInterview(db, [interviewer.id], hr.id);
    await db.insert(interviewFeedback).values({
      interviewId,
      interviewerUserId: interviewer.id,
      rating: 4,
      recommendation: 'hire',
      comments: 'visible to assigned panel',
    });

    const tokenForInterviewer = await loginAs(integration, 'interviewer');
    const response = await request(integration.app.getHttpServer())
      .get(`/admin/interviews/${interviewId}/feedback`)
      .set('Authorization', `Bearer ${tokenForInterviewer}`);

    expect(response.status).toBe(200);
    expect(response.body.feedback).toHaveLength(1);
    expect(response.body.feedback[0].comments).toBe('visible to assigned panel');
  });

  it('rejects feedback list reads from a user not on the panel', async () => {
    const manager = await userByRole(db, 'manager');
    const hr = await userByRole(db, 'hr');
    const { interviewId } = await seedInterview(db, [manager.id], hr.id);
    await db.insert(interviewFeedback).values({
      interviewId,
      interviewerUserId: manager.id,
      rating: 4,
      recommendation: 'hire',
      comments: 'not visible to unrelated interviewer',
    });

    const tokenForInterviewer = await loginAs(integration, 'interviewer');
    const response = await request(integration.app.getHttpServer())
      .get(`/admin/interviews/${interviewId}/feedback`)
      .set('Authorization', `Bearer ${tokenForInterviewer}`);

    expect(response.status).toBe(403);
  });

  it('allows HR to list feedback for any interview', async () => {
    const manager = await userByRole(db, 'manager');
    const hr = await userByRole(db, 'hr');
    const { interviewId } = await seedInterview(db, [manager.id], hr.id);
    await db.insert(interviewFeedback).values({
      interviewId,
      interviewerUserId: manager.id,
      rating: 4,
      recommendation: 'hire',
      comments: 'visible to hr',
    });

    const hrToken = await loginAs(integration, 'hr');
    const response = await request(integration.app.getHttpServer())
      .get(`/admin/interviews/${interviewId}/feedback`)
      .set('Authorization', `Bearer ${hrToken}`);

    expect(response.status).toBe(200);
    expect(response.body.feedback).toHaveLength(1);
    expect(response.body.feedback[0].comments).toBe('visible to hr');
  });

  // ─── excuse ────────────────────────────────────────────────────────────

  it('lets HR excuse a panel member with a reason', async () => {
    const hrToken = await loginAs(integration, 'hr');
    const hr = await userByRole(db, 'hr');
    const interviewer = await userByRole(db, 'interviewer');
    const { interviewId } = await seedInterview(db, [interviewer.id], hr.id);

    const response = await request(integration.app.getHttpServer())
      .post(`/admin/interviews/${interviewId}/excuse`)
      .set('Authorization', `Bearer ${hrToken}`)
      .send({ userId: interviewer.id, reason: 'on PTO' });
    expect(response.status).toBe(201);
    expect(response.body.panelMember.excusedAt).not.toBeNull();
    expect(response.body.panelMember.excusedReason).toBe('on PTO');
  });

  it('rejects excusing the same panel member twice', async () => {
    const hrToken = await loginAs(integration, 'hr');
    const hr = await userByRole(db, 'hr');
    const interviewer = await userByRole(db, 'interviewer');
    const { interviewId } = await seedInterview(db, [interviewer.id], hr.id);

    await request(integration.app.getHttpServer())
      .post(`/admin/interviews/${interviewId}/excuse`)
      .set('Authorization', `Bearer ${hrToken}`)
      .send({ userId: interviewer.id, reason: 'a' });

    const second = await request(integration.app.getHttpServer())
      .post(`/admin/interviews/${interviewId}/excuse`)
      .set('Authorization', `Bearer ${hrToken}`)
      .send({ userId: interviewer.id, reason: 'b' });
    expect(second.status).toBe(409);
  });

  it('rejects an excused interviewer from submitting feedback', async () => {
    const hrToken = await loginAs(integration, 'hr');
    const hr = await userByRole(db, 'hr');
    const interviewer = await userByRole(db, 'interviewer');
    const { interviewId } = await seedInterview(db, [interviewer.id], hr.id);

    await request(integration.app.getHttpServer())
      .post(`/admin/interviews/${interviewId}/excuse`)
      .set('Authorization', `Bearer ${hrToken}`)
      .send({ userId: interviewer.id, reason: 'a' });

    const tokenForInterviewer = await loginAs(integration, 'interviewer');
    const response = await request(integration.app.getHttpServer())
      .post(`/admin/interviews/${interviewId}/feedback`)
      .set('Authorization', `Bearer ${tokenForInterviewer}`)
      .send({ rating: 4, recommendation: 'hire' });
    expect(response.status).toBe(403);
  });

  // ─── outcome precondition matrix ───────────────────────────────────────

  async function submitFeedback(
    integrationApp: IntegrationApp,
    role: 'hr' | 'interviewer' | 'manager',
    interviewId: string,
  ) {
    const tok = await loginAs(integrationApp, role);
    return request(integrationApp.app.getHttpServer())
      .post(`/admin/interviews/${interviewId}/feedback`)
      .set('Authorization', `Bearer ${tok}`)
      .send({ rating: 4, recommendation: 'hire' });
  }

  it('rejects mark-outcome when not every non-excused panel member submitted', async () => {
    const hrToken = await loginAs(integration, 'hr');
    const hr = await userByRole(db, 'hr');
    const interviewer = await userByRole(db, 'interviewer');
    const manager = await userByRole(db, 'manager');
    const { interviewId } = await seedInterview(db, [interviewer.id, manager.id], hr.id);

    // Only interviewer submits; manager is missing.
    await submitFeedback(integration, 'interviewer', interviewId);

    const response = await request(integration.app.getHttpServer())
      .post(`/admin/interviews/${interviewId}/outcome`)
      .set('Authorization', `Bearer ${hrToken}`)
      .send({ outcome: 'passed' });
    expect(response.status).toBe(409);
    expect(response.body.code).toBe('RECRUIT_FEEDBACK_INCOMPLETE');
  });

  it('rejects mark-outcome when all panel are excused and no feedback', async () => {
    const hrToken = await loginAs(integration, 'hr');
    const hr = await userByRole(db, 'hr');
    const interviewer = await userByRole(db, 'interviewer');
    const { interviewId } = await seedInterview(db, [interviewer.id], hr.id);
    await request(integration.app.getHttpServer())
      .post(`/admin/interviews/${interviewId}/excuse`)
      .set('Authorization', `Bearer ${hrToken}`)
      .send({ userId: interviewer.id, reason: 'a' });

    const response = await request(integration.app.getHttpServer())
      .post(`/admin/interviews/${interviewId}/outcome`)
      .set('Authorization', `Bearer ${hrToken}`)
      .send({ outcome: 'passed' });
    expect(response.status).toBe(409);
    expect(response.body.code).toBe('RECRUIT_FEEDBACK_EMPTY');
  });

  it('accepts mark-outcome when every non-excused member submitted', async () => {
    const hrToken = await loginAs(integration, 'hr');
    const hr = await userByRole(db, 'hr');
    const interviewer = await userByRole(db, 'interviewer');
    const manager = await userByRole(db, 'manager');
    const { interviewId, candidateId } = await seedInterview(
      db,
      [interviewer.id, manager.id],
      hr.id,
    );

    await request(integration.app.getHttpServer())
      .post(`/admin/interviews/${interviewId}/excuse`)
      .set('Authorization', `Bearer ${hrToken}`)
      .send({ userId: manager.id, reason: 'unavailable' });
    await submitFeedback(integration, 'interviewer', interviewId);

    const response = await request(integration.app.getHttpServer())
      .post(`/admin/interviews/${interviewId}/outcome`)
      .set('Authorization', `Bearer ${hrToken}`)
      .send({ outcome: 'passed' });

    expect(response.status).toBe(201);
    expect(response.body.interview.roundOutcome).toBe('passed');

    const events = await db
      .select()
      .from(candidateEvents)
      .where(eq(candidateEvents.candidateId, candidateId));
    expect(events.some((e) => e.eventType === 'round_passed')).toBe(true);
  });

  // ─── cancel ────────────────────────────────────────────────────────────

  it('cancels a round, preserves feedback, and appends event', async () => {
    const hrToken = await loginAs(integration, 'hr');
    const hr = await userByRole(db, 'hr');
    const interviewer = await userByRole(db, 'interviewer');
    const { interviewId, candidateId } = await seedInterview(db, [interviewer.id], hr.id);
    await submitFeedback(integration, 'interviewer', interviewId);

    const response = await request(integration.app.getHttpServer())
      .post(`/admin/interviews/${interviewId}/cancel`)
      .set('Authorization', `Bearer ${hrToken}`)
      .send({ reason: 'candidate no-show' });

    expect(response.status).toBe(201);
    expect(response.body.interview.cancelledAt).not.toBeNull();
    expect(response.body.interview.roundOutcome).toBe('cancelled');
    const events = await db
      .select()
      .from(candidateEvents)
      .where(eq(candidateEvents.candidateId, candidateId));
    expect(events.some((e) => e.eventType === 'round_cancelled')).toBe(true);
    expect(events.some((e) => e.eventType === 'feedback_submitted')).toBe(true);
  });

  it('rejects cancelling without a reason', async () => {
    const hrToken = await loginAs(integration, 'hr');
    const hr = await userByRole(db, 'hr');
    const interviewer = await userByRole(db, 'interviewer');
    const { interviewId } = await seedInterview(db, [interviewer.id], hr.id);

    const response = await request(integration.app.getHttpServer())
      .post(`/admin/interviews/${interviewId}/cancel`)
      .set('Authorization', `Bearer ${hrToken}`)
      .send({ reason: '' });
    expect(response.status).toBe(400);
  });
});
