/**
 * Integration tests for HR-18 slice 6 become-employee wizard.
 *
 * End-to-end chain: candidate(offer_accepted) → draft → employment →
 * payroll-setup → activate, with precondition guards on each step:
 *   - wrong stage on draft creation        → 409
 *   - duplicate draft is idempotent
 *   - activate without employment          → RECRUIT_ACTIVATE_NEEDS_EMPLOYMENT
 *   - activate without payroll             → RECRUIT_ACTIVATE_NEEDS_PAYROLL
 *   - draft employees skipped by payroll runner via active=false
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
import { encryptSalary } from '@/payroll/encryption.helper';
import {
  candidates,
  candidateEvents,
  employees,
  employeePayrollProfiles,
  offers,
  salaryAccessLog,
} from '@/db/schema';

interface UserRow {
  id: string;
}

async function userByRole(db: Db, role: string): Promise<UserRow> {
  const res = await db.execute(sql`SELECT id FROM users WHERE role = ${role} LIMIT 1`);
  return res.rows[0] as UserRow;
}

async function seedAcceptedCandidate(db: Db, hrUserId: string) {
  const [candidate] = await db
    .insert(candidates)
    .values({
      fullName: 'Test Candidate',
      email: `cand-${Math.random().toString(36).slice(2)}@example.com`,
      positionApplied: 'Engineer',
      stage: 'offer_accepted',
    })
    .returning();
  // Offer compensation is encrypted at rest (HR-42 Phase 3): write the
  // ciphertext + keyId the same way OffersController does on real inserts.
  const salaryEnc = encryptSalary(120_000_000);
  await db.insert(offers).values({
    candidateId: candidate!.id,
    salaryAmountEncrypted: salaryEnc.ciphertext,
    keyId: salaryEnc.keyId,
    salaryCurrency: 'IDR',
    startDate: '2026-07-01',
    letterS3Bucket: 'b',
    letterS3Key: 'k',
    sentByUserId: hrUserId,
    acceptedAt: new Date(),
  });
  return candidate!;
}

const VALID_EMPLOYMENT = {
  jobGrade: 'associate',
  title: 'Software Engineer',
  targetEmploymentStatus: 'probation',
};

const VALID_PAYROLL = {
  baseSalary: 12_000_000,
  bankName: 'BCA',
  bankAccount: '1234567890',
  taxId: '01.234.567.8-901.000',
};

describe('become-employee integration', () => {
  let container: ContainerHandle;
  let integration: IntegrationApp;
  let db: Db;

  beforeAll(async () => {
    process.env.RECRUITMENT_LIFECYCLE_V2 = 'true';
    container = await startPostgresContainer();
    integration = await bootIntegrationApp(container);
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
    // resetCandidateState wipes recruitment + draft employees + payroll
    // profiles without cascading into users. salary_access_log doesn't
    // affect any FK chain so a direct TRUNCATE is fine.
    await resetCandidateState(db);
    await db.execute(sql`TRUNCATE salary_access_log RESTART IDENTITY`);
  });

  // ─── draft creation ───────────────────────────────────────────────────

  it('creates a draft employee from an accepted candidate', async () => {
    const token = await loginAs(integration, 'hr');
    const hr = await userByRole(db, 'hr');
    const candidate = await seedAcceptedCandidate(db, hr.id);

    const response = await request(integration.app.getHttpServer())
      .post(`/admin/candidates/${candidate.id}/become-employee/draft`)
      .set('Authorization', `Bearer ${token}`)
      .send({});

    expect(response.status).toBe(201);
    expect(response.body.employee.employmentStatus).toBe('draft');
    expect(response.body.employee.active).toBe(false);
    expect(response.body.created).toBe(true);

    const events = await db
      .select()
      .from(candidateEvents)
      .where(eq(candidateEvents.candidateId, candidate.id));
    expect(events.some((e) => e.eventType === 'draft_created')).toBe(true);
  });

  it('returns the existing draft idempotently when called twice', async () => {
    const token = await loginAs(integration, 'hr');
    const hr = await userByRole(db, 'hr');
    const candidate = await seedAcceptedCandidate(db, hr.id);

    const first = await request(integration.app.getHttpServer())
      .post(`/admin/candidates/${candidate.id}/become-employee/draft`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    const firstId = first.body.employee.id;

    const second = await request(integration.app.getHttpServer())
      .post(`/admin/candidates/${candidate.id}/become-employee/draft`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(second.status).toBe(201);
    expect(second.body.created).toBe(false);
    expect(second.body.employee.id).toBe(firstId);
  });

  it('rejects draft when stage is not offer_accepted', async () => {
    const token = await loginAs(integration, 'hr');
    const [candidate] = await db
      .insert(candidates)
      .values({
        fullName: 'A',
        email: `c-${Math.random()}@x`,
        positionApplied: 'X',
        stage: 'interviewing',
      })
      .returning();
    const response = await request(integration.app.getHttpServer())
      .post(`/admin/candidates/${candidate!.id}/become-employee/draft`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(response.status).toBe(409);
  });

  // ─── full wizard chain → activation ───────────────────────────────────

  async function runWizardTo(integrationApp: IntegrationApp, candidateId: string, token: string) {
    await request(integrationApp.app.getHttpServer())
      .post(`/admin/candidates/${candidateId}/become-employee/draft`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    const draftRow = await integrationApp.app
      .get<Db>(DB)
      .select()
      .from(employees)
      .where(eq(employees.candidateId, candidateId));
    return draftRow[0]!.id;
  }

  it('completes the chain candidate → draft → employment → payroll → activate', async () => {
    const token = await loginAs(integration, 'hr');
    const hr = await userByRole(db, 'hr');
    const candidate = await seedAcceptedCandidate(db, hr.id);
    const draftId = await runWizardTo(integration, candidate.id, token);

    const employmentRes = await request(integration.app.getHttpServer())
      .patch(`/admin/employees/${draftId}/employment`)
      .set('Authorization', `Bearer ${token}`)
      .send(VALID_EMPLOYMENT);
    expect(employmentRes.status).toBe(200);

    const payrollRes = await request(integration.app.getHttpServer())
      .patch(`/admin/employees/${draftId}/payroll-setup`)
      .set('Authorization', `Bearer ${token}`)
      .send(VALID_PAYROLL);
    expect(payrollRes.status).toBe(200);

    const profile = await db
      .select()
      .from(employeePayrollProfiles)
      .where(eq(employeePayrollProfiles.employeeId, draftId));
    expect(profile).toHaveLength(1);
    expect(profile[0]!.baseSalaryEncrypted).not.toBe('12000000'); // encrypted

    const auditRows = await db
      .select()
      .from(salaryAccessLog)
      .where(eq(salaryAccessLog.employeeId, draftId));
    expect(
      auditRows.some((r) => r.reasonCode === 'onboarding' && r.fieldName === 'base_salary'),
    ).toBe(true);

    const activateRes = await request(integration.app.getHttpServer())
      .post(`/admin/employees/${draftId}/activate`)
      .set('Authorization', `Bearer ${token}`);
    expect(activateRes.status).toBe(201);
    expect(activateRes.body.employee.employmentStatus).toBe('probation');
    expect(activateRes.body.employee.active).toBe(true);

    // Candidate advanced to 'hired'
    const [updatedCandidate] = await db
      .select()
      .from(candidates)
      .where(eq(candidates.id, candidate.id));
    expect(updatedCandidate!.stage).toBe('hired');

    const events = await db
      .select()
      .from(candidateEvents)
      .where(eq(candidateEvents.candidateId, candidate.id));
    expect(events.some((e) => e.eventType === 'employee_created')).toBe(true);
  });

  // ─── activation guards ───────────────────────────────────────────────

  it('rejects activate when employment step is missing', async () => {
    const token = await loginAs(integration, 'hr');
    const hr = await userByRole(db, 'hr');
    const candidate = await seedAcceptedCandidate(db, hr.id);
    const draftId = await runWizardTo(integration, candidate.id, token);

    const response = await request(integration.app.getHttpServer())
      .post(`/admin/employees/${draftId}/activate`)
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(409);
    expect(response.body.code).toBe('RECRUIT_ACTIVATE_NEEDS_EMPLOYMENT');
  });

  it('rejects activate when payroll step is missing', async () => {
    const token = await loginAs(integration, 'hr');
    const hr = await userByRole(db, 'hr');
    const candidate = await seedAcceptedCandidate(db, hr.id);
    const draftId = await runWizardTo(integration, candidate.id, token);

    await request(integration.app.getHttpServer())
      .patch(`/admin/employees/${draftId}/employment`)
      .set('Authorization', `Bearer ${token}`)
      .send(VALID_EMPLOYMENT);

    const response = await request(integration.app.getHttpServer())
      .post(`/admin/employees/${draftId}/activate`)
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(409);
    expect(response.body.code).toBe('RECRUIT_ACTIVATE_NEEDS_PAYROLL');
  });

  // ─── uniqueness ───────────────────────────────────────────────────────

  it('partial-unique index prevents two employees mapping to the same candidate', async () => {
    const hr = await userByRole(db, 'hr');
    const candidate = await seedAcceptedCandidate(db, hr.id);
    const [first] = await db
      .insert(employees)
      .values({
        employeeCode: 'X1',
        fullName: 'X',
        email: `x1-${Math.random()}@x`,
        // Direct drizzle inserts must pass both:
        //  - country_code: migration omits DEFAULT 'ID' (drift from
        //    schema's .default('ID'))
        //  - job_grade: text FK to job_grades.code, must be one of the
        //    baseline codes seeded by migration 0008 (associate, etc.)
        jobGrade: 'associate',
        employmentStatus: 'draft',
        joinDate: new Date(),
        countryCode: 'ID',
        candidateId: candidate.id,
        active: false,
      })
      .returning();
    expect(first).toBeDefined();

    await expect(
      db.insert(employees).values({
        employeeCode: 'X2',
        fullName: 'X',
        email: `x2-${Math.random()}@x`,
        // Direct drizzle inserts must pass both:
        //  - country_code: migration omits DEFAULT 'ID' (drift from
        //    schema's .default('ID'))
        //  - job_grade: text FK to job_grades.code, must be one of the
        //    baseline codes seeded by migration 0008 (associate, etc.)
        jobGrade: 'associate',
        employmentStatus: 'draft',
        joinDate: new Date(),
        countryCode: 'ID',
        candidateId: candidate.id,
        active: false,
      }),
    ).rejects.toThrow();
  });

  // ─── draft excluded from active employees ────────────────────────────

  it('draft employees have active=false (used by payroll runner to exclude them)', async () => {
    const token = await loginAs(integration, 'hr');
    const hr = await userByRole(db, 'hr');
    const candidate = await seedAcceptedCandidate(db, hr.id);
    await runWizardTo(integration, candidate.id, token);
    const [draft] = await db
      .select()
      .from(employees)
      .where(eq(employees.candidateId, candidate.id));
    expect(draft!.active).toBe(false);
  });

  // ─── forbidNonWhitelisted unknown-field rejection ──────────────────────

  it('rejects PATCH /employees/:id/employment with an unknown field (400)', async () => {
    const token = await loginAs(integration, 'hr');
    const hr = await userByRole(db, 'hr');
    const candidate = await seedAcceptedCandidate(db, hr.id);
    await runWizardTo(integration, candidate.id, token);
    const [draft] = await db
      .select()
      .from(employees)
      .where(eq(employees.candidateId, candidate.id));
    const draftId = draft!.id;

    const response = await request(integration.app.getHttpServer())
      .patch(`/admin/employees/${draftId}/employment`)
      .set('Authorization', `Bearer ${token}`)
      .send({ ...VALID_EMPLOYMENT, bogusField: 'should-be-rejected' });

    expect(response.status).toBe(400);
    expect(response.body.message).toBeDefined();
  });

  it('rejects PATCH /employees/:id/payroll-setup with an unknown field (400)', async () => {
    const token = await loginAs(integration, 'hr');
    const hr = await userByRole(db, 'hr');
    const candidate = await seedAcceptedCandidate(db, hr.id);
    await runWizardTo(integration, candidate.id, token);
    const [draft] = await db
      .select()
      .from(employees)
      .where(eq(employees.candidateId, candidate.id));
    const draftId = draft!.id;

    const response = await request(integration.app.getHttpServer())
      .patch(`/admin/employees/${draftId}/payroll-setup`)
      .set('Authorization', `Bearer ${token}`)
      .send({ ...VALID_PAYROLL, spuriousKey: true });

    expect(response.status).toBe(400);
    expect(response.body.message).toBeDefined();
  });

  // ─── action-level route permission denial ──────────────────────────────

  it('returns 403 when a non-HR role hits employment capture endpoint', async () => {
    const token = await loginAs(integration, 'employee');
    const hr = await userByRole(db, 'hr');
    const candidate = await seedAcceptedCandidate(db, hr.id);
    await runWizardTo(integration, candidate.id, await loginAs(integration, 'hr'));
    const [draft] = await db
      .select()
      .from(employees)
      .where(eq(employees.candidateId, candidate.id));

    const response = await request(integration.app.getHttpServer())
      .patch(`/admin/employees/${draft!.id}/employment`)
      .set('Authorization', `Bearer ${token}`)
      .send(VALID_EMPLOYMENT);

    expect(response.status).toBe(403);
  });

  it('returns 403 when a non-HR role hits payroll-setup endpoint', async () => {
    const token = await loginAs(integration, 'employee');
    const hr = await userByRole(db, 'hr');
    const candidate = await seedAcceptedCandidate(db, hr.id);
    await runWizardTo(integration, candidate.id, await loginAs(integration, 'hr'));
    const [draft] = await db
      .select()
      .from(employees)
      .where(eq(employees.candidateId, candidate.id));

    const response = await request(integration.app.getHttpServer())
      .patch(`/admin/employees/${draft!.id}/payroll-setup`)
      .set('Authorization', `Bearer ${token}`)
      .send(VALID_PAYROLL);

    expect(response.status).toBe(403);
  });

  it('returns 403 when a non-HR role hits activate endpoint', async () => {
    const token = await loginAs(integration, 'employee');
    const hr = await userByRole(db, 'hr');
    const candidate = await seedAcceptedCandidate(db, hr.id);
    await runWizardTo(integration, candidate.id, await loginAs(integration, 'hr'));
    const [draft] = await db
      .select()
      .from(employees)
      .where(eq(employees.candidateId, candidate.id));

    const response = await request(integration.app.getHttpServer())
      .post(`/admin/employees/${draft!.id}/activate`)
      .set('Authorization', `Bearer ${token}`)
      .send({});

    expect(response.status).toBe(403);
  });
});
