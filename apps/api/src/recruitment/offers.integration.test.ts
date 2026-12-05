/**
 * Integration tests for HR-18 slice 5 offers controller.
 *
 * Covers the send-offer gate matrix, accept/decline transitions, and the
 * end-state audit trail. The mailer runs in dry-run (no RESEND_API_KEY)
 * so we don't actually post — the processor side is exercised indirectly
 * via the queue.add call (which we don't await drain on).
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
  candidateRoundSequence,
  candidateEvents,
  interviews,
  roundTypeTemplates,
  offers,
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

async function seedCandidateAtStage(
  db: Db,
  stage: 'new' | 'interviewing' | 'offer_sent' | 'offer_accepted' | 'offer_declined',
) {
  const [row] = await db
    .insert(candidates)
    .values({
      fullName: 'Test Candidate',
      email: `candidate-${Math.random().toString(36).slice(2)}@example.com`,
      positionApplied: 'Engineer',
      stage,
    })
    .returning();
  return row!;
}

async function seedTemplate(db: Db, createdByUserId: string, name = `T-${Math.random()}`) {
  const [row] = await db
    .insert(roundTypeTemplates)
    .values({ name, expectedMinutes: 45, createdByUserId })
    .returning();
  return row!;
}

async function seedPassedRound(
  db: Db,
  candidateId: string,
  templateId: string,
  position: number,
  createdByUserId: string,
) {
  await db.insert(candidateRoundSequence).values({
    candidateId,
    templateId,
    position,
    templateName: 'Tech Screen',
    templateExpectedMinutes: 45,
  });
  await db.insert(interviews).values({
    candidateId,
    scheduledAt: new Date(),
    durationMinutes: 60,
    interviewType: 'video',
    createdByUserId,
    sequencePosition: position,
    roundOutcome: 'passed',
  });
}

describe('offers integration', () => {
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
    await resetRoundTemplates(db);
  });

  // ─── send-offer gate ──────────────────────────────────────────────────

  it('rejects send when candidate stage is not interviewing', async () => {
    const token = await loginAs(integration, 'hr');
    const candidate = await seedCandidateAtStage(db, 'new');

    const response = await request(integration.app.getHttpServer())
      .post(`/admin/candidates/${candidate.id}/offer`)
      .set('Authorization', `Bearer ${token}`)
      .send({ salaryAmount: 1000, salaryCurrency: 'IDR', startDate: '2026-07-01' });

    expect(response.status).toBe(409);
  });

  it('rejects send when there is no round sequence', async () => {
    const token = await loginAs(integration, 'hr');
    const candidate = await seedCandidateAtStage(db, 'interviewing');

    const response = await request(integration.app.getHttpServer())
      .post(`/admin/candidates/${candidate.id}/offer`)
      .set('Authorization', `Bearer ${token}`)
      .send({ salaryAmount: 1000, salaryCurrency: 'IDR', startDate: '2026-07-01' });

    expect(response.status).toBe(409);
    expect(response.body.code).toBe('RECRUIT_OFFER_NO_SEQUENCE');
  });

  it('rejects send when one or more rounds have not passed', async () => {
    const token = await loginAs(integration, 'hr');
    const hr = await userByRole(db, 'hr');
    const candidate = await seedCandidateAtStage(db, 'interviewing');
    const tpl1 = await seedTemplate(db, hr.id, 'T-1');
    const tpl2 = await seedTemplate(db, hr.id, 'T-2');
    await seedPassedRound(db, candidate.id, tpl1.id, 1, hr.id);
    // Position 2 sequence row but no passing interview
    await db.insert(candidateRoundSequence).values({
      candidateId: candidate.id,
      templateId: tpl2.id,
      position: 2,
      templateName: 'Onsite',
      templateExpectedMinutes: 240,
    });

    const response = await request(integration.app.getHttpServer())
      .post(`/admin/candidates/${candidate.id}/offer`)
      .set('Authorization', `Bearer ${token}`)
      .send({ salaryAmount: 1000, salaryCurrency: 'IDR', startDate: '2026-07-01' });

    expect(response.status).toBe(409);
    expect(response.body.code).toBe('RECRUIT_OFFER_ROUNDS_PENDING');
    expect(response.body.params?.pending).toBe(1);
  });

  it('sends an offer when every round has passed', async () => {
    const token = await loginAs(integration, 'hr');
    const hr = await userByRole(db, 'hr');
    const candidate = await seedCandidateAtStage(db, 'interviewing');
    const tpl1 = await seedTemplate(db, hr.id, 'T-only');
    await seedPassedRound(db, candidate.id, tpl1.id, 1, hr.id);

    const response = await request(integration.app.getHttpServer())
      .post(`/admin/candidates/${candidate.id}/offer`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        salaryAmount: 120_000_000,
        salaryCurrency: 'IDR',
        bonusAmount: 10_000_000,
        startDate: '2026-07-01',
      });

    expect(response.status).toBe(201);
    expect(response.body.offer.deliveryState).toBe('queued');
    expect(response.body.candidate.stage).toBe('offer_sent');

    const offerRows = await db.select().from(offers).where(eq(offers.candidateId, candidate.id));
    expect(offerRows).toHaveLength(1);
    const events = await db
      .select()
      .from(candidateEvents)
      .where(eq(candidateEvents.candidateId, candidate.id));
    expect(events.some((e) => e.eventType === 'offer_sent')).toBe(true);
  });

  it('rejects sending a second offer to the same candidate', async () => {
    const token = await loginAs(integration, 'hr');
    const hr = await userByRole(db, 'hr');
    const candidate = await seedCandidateAtStage(db, 'interviewing');
    const tpl1 = await seedTemplate(db, hr.id, 'T-only');
    await seedPassedRound(db, candidate.id, tpl1.id, 1, hr.id);

    const body = {
      salaryAmount: 1000,
      salaryCurrency: 'IDR',
      startDate: '2026-07-01',
    };
    const first = await request(integration.app.getHttpServer())
      .post(`/admin/candidates/${candidate.id}/offer`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
    expect(first.status).toBe(201);

    // Candidate is now offer_sent; second attempt fails on the stage gate.
    const second = await request(integration.app.getHttpServer())
      .post(`/admin/candidates/${candidate.id}/offer`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
    expect(second.status).toBe(409);
  });

  // ─── accept / decline ──────────────────────────────────────────────────

  async function sendOffer(token: string, candidateId: string) {
    return request(integration.app.getHttpServer())
      .post(`/admin/candidates/${candidateId}/offer`)
      .set('Authorization', `Bearer ${token}`)
      .send({ salaryAmount: 1000, salaryCurrency: 'IDR', startDate: '2026-07-01' });
  }

  it('accepts an offer and advances candidate to offer_accepted', async () => {
    const token = await loginAs(integration, 'hr');
    const hr = await userByRole(db, 'hr');
    const candidate = await seedCandidateAtStage(db, 'interviewing');
    const tpl1 = await seedTemplate(db, hr.id);
    await seedPassedRound(db, candidate.id, tpl1.id, 1, hr.id);
    await sendOffer(token, candidate.id);

    const response = await request(integration.app.getHttpServer())
      .post(`/admin/candidates/${candidate.id}/offer/accept`)
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(201);
    expect(response.body.candidate.stage).toBe('offer_accepted');
    expect(response.body.offer.acceptedAt).not.toBeNull();
  });

  it('declines an offer with a reason and advances to offer_declined', async () => {
    const token = await loginAs(integration, 'hr');
    const hr = await userByRole(db, 'hr');
    const candidate = await seedCandidateAtStage(db, 'interviewing');
    const tpl1 = await seedTemplate(db, hr.id);
    await seedPassedRound(db, candidate.id, tpl1.id, 1, hr.id);
    await sendOffer(token, candidate.id);

    const response = await request(integration.app.getHttpServer())
      .post(`/admin/candidates/${candidate.id}/offer/decline`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'accepted another offer' });
    expect(response.status).toBe(201);
    expect(response.body.candidate.stage).toBe('offer_declined');
    expect(response.body.offer.declineReason).toBe('accepted another offer');
  });

  it('rejects decline without a reason', async () => {
    const token = await loginAs(integration, 'hr');
    const hr = await userByRole(db, 'hr');
    const candidate = await seedCandidateAtStage(db, 'interviewing');
    const tpl1 = await seedTemplate(db, hr.id);
    await seedPassedRound(db, candidate.id, tpl1.id, 1, hr.id);
    await sendOffer(token, candidate.id);

    const response = await request(integration.app.getHttpServer())
      .post(`/admin/candidates/${candidate.id}/offer/decline`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: '' });
    expect(response.status).toBe(400);
  });

  it('rejects accept when stage is not offer_sent', async () => {
    const token = await loginAs(integration, 'hr');
    const candidate = await seedCandidateAtStage(db, 'interviewing');

    const response = await request(integration.app.getHttpServer())
      .post(`/admin/candidates/${candidate.id}/offer/accept`)
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(409);
  });

  // ─── feature flag ─────────────────────────────────────────────────────

  it('returns 503 when the lifecycle flag is disabled', async () => {
    delete process.env.RECRUITMENT_LIFECYCLE_V2;
    try {
      const token = await loginAs(integration, 'hr');
      const candidate = await seedCandidateAtStage(db, 'interviewing');
      const response = await request(integration.app.getHttpServer())
        .post(`/admin/candidates/${candidate.id}/offer`)
        .set('Authorization', `Bearer ${token}`)
        .send({ salaryAmount: 1, salaryCurrency: 'IDR', startDate: '2026-07-01' });
      expect(response.status).toBe(503);
    } finally {
      process.env.RECRUITMENT_LIFECYCLE_V2 = 'true';
    }
  });
});
