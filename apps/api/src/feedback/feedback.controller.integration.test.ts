/**
 * Integration tests for FeedbackController — covers both the user-facing
 * `/feedback`+`/feedback/mine` endpoints and the admin-only `/admin/feedback`
 * + `/admin/feedback/bulk-upgrade` endpoints.
 *
 * FeedbackController has NO `@RequiresRoute` decorator and NO class-level
 * `@Roles`, so it is NOT covered by the role-route-matrix integration test.
 * That makes explicit role coverage important — particularly for the admin
 * paths which are only protected by method-level `@Roles('hr','system_admin')`.
 *
 * Endpoints + auth contract:
 *   POST /feedback           → any authenticated user
 *   GET  /feedback/mine      → any authenticated user (sees their own only)
 *   GET  /admin/feedback     → hr, system_admin only
 *   PATCH /admin/feedback/bulk-upgrade → hr, system_admin only
 */

import 'reflect-metadata';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import {
  startPostgresContainer,
  stopPostgresContainer,
  type ContainerHandle,
} from '@test/postgres-container';
import { bootIntegrationApp, shutdownIntegrationApp, type IntegrationApp } from '@test/app-factory';
import { ALL_TEST_ROLES, loginAs, resetAuthFixtureCache } from '@test/auth';
import type { AppRole } from '@/auth/auth.service';

interface FeedbackRow {
  id: string;
  title: string;
  body: string;
  submittedByEmail: string;
  submittedByRole: AppRole;
  doUpgrade: boolean;
}

interface CreateResponse {
  feedback: FeedbackRow;
}

interface ListResponse {
  items: FeedbackRow[];
  page: number;
  pageSize: number;
  total: number;
}

interface BulkUpgradeResponse {
  updated: { id: string; doUpgrade: boolean }[];
  count: number;
}

const ADMIN_ALLOWED: readonly AppRole[] = ['hr', 'system_admin'];
const ADMIN_DENIED: readonly AppRole[] = ['employee', 'manager', 'director', 'finance'];

describe('/feedback + /admin/feedback — integration', () => {
  let container: ContainerHandle;
  let integration: IntegrationApp;

  beforeAll(async () => {
    container = await startPostgresContainer();
    integration = await bootIntegrationApp(container);
  }, 120_000);

  afterAll(async () => {
    if (integration) await shutdownIntegrationApp(integration);
    if (container) await stopPostgresContainer(container);
    resetAuthFixtureCache();
  });

  // ── Auth: unauth ────────────────────────────────────────────────────────────

  it('returns 401 when POST /feedback has no Authorization header', async () => {
    const response = await request(integration.app.getHttpServer())
      .post('/feedback')
      .send({ title: 'no auth', body: 'should be rejected' });
    expect(response.status).toBe(401);
  });

  it('returns 401 when GET /admin/feedback has no Authorization header', async () => {
    const response = await request(integration.app.getHttpServer()).get('/admin/feedback');
    expect(response.status).toBe(401);
  });

  // ── POST /feedback — any authenticated role ────────────────────────────────

  it.each(ALL_TEST_ROLES)('allows %s to POST /feedback', async (role) => {
    const token = await loginAs(integration, role);
    const response = await request(integration.app.getHttpServer())
      .post('/feedback')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: `Feedback from ${role}`,
        body: `Body content submitted as the ${role} fixture user.`,
      });
    expect(response.status).toBe(201);
    const body = response.body as CreateResponse;
    expect(body.feedback.title).toBe(`Feedback from ${role}`);
    expect(body.feedback.submittedByRole).toBe(role);
    expect(body.feedback.doUpgrade).toBe(false);
  });

  // ── GET /feedback/mine — sees only the caller's own rows ───────────────────

  it('GET /feedback/mine returns only the caller-submitted rows', async () => {
    const employeeToken = await loginAs(integration, 'employee');
    // Seed a row owned by employee.
    await request(integration.app.getHttpServer())
      .post('/feedback')
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({ title: 'mine-only-marker', body: 'visible to me only' });

    // employee sees at least one row, all belonging to them.
    const mineRes = await request(integration.app.getHttpServer())
      .get('/feedback/mine')
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(mineRes.status).toBe(200);
    const mineBody = mineRes.body as ListResponse;
    expect(mineBody.items.length).toBeGreaterThan(0);
    for (const row of mineBody.items) {
      expect(row.submittedByEmail).toBe('employee@integration.test');
    }
  });

  // ── GET /admin/feedback — role matrix ───────────────────────────────────────

  it.each(ADMIN_ALLOWED)('allows %s to GET /admin/feedback', async (role) => {
    const token = await loginAs(integration, role);
    const response = await request(integration.app.getHttpServer())
      .get('/admin/feedback')
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(200);
    const body = response.body as ListResponse;
    expect(Array.isArray(body.items)).toBe(true);
    expect(typeof body.total).toBe('number');
  });

  it.each(ADMIN_DENIED)('denies %s GET /admin/feedback with 403', async (role) => {
    const token = await loginAs(integration, role);
    const response = await request(integration.app.getHttpServer())
      .get('/admin/feedback')
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(403);
  });

  // ── GET /admin/feedback?doUpgrade=true → server filters ────────────────────

  it('GET /admin/feedback?doUpgrade=true returns only flagged rows', async () => {
    const token = await loginAs(integration, 'hr');
    // Create one row and flag it via bulk-upgrade so the filter has something
    // to return.
    const createRes = await request(integration.app.getHttpServer())
      .post('/feedback')
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'flag-me', body: 'should appear under doUpgrade=true' });
    expect(createRes.status).toBe(201);
    const id = (createRes.body as CreateResponse).feedback.id;

    const bulkRes = await request(integration.app.getHttpServer())
      .patch('/admin/feedback/bulk-upgrade')
      .set('Authorization', `Bearer ${token}`)
      .send({ ids: [id], doUpgrade: true });
    expect(bulkRes.status).toBe(200);
    const bulkBody = bulkRes.body as BulkUpgradeResponse;
    expect(bulkBody.count).toBe(1);
    expect(bulkBody.updated[0]?.doUpgrade).toBe(true);

    const filteredRes = await request(integration.app.getHttpServer())
      .get('/admin/feedback?doUpgrade=true')
      .set('Authorization', `Bearer ${token}`);
    expect(filteredRes.status).toBe(200);
    const filtered = filteredRes.body as ListResponse;
    expect(filtered.items.every((row) => row.doUpgrade === true)).toBe(true);
    expect(filtered.items.some((row) => row.id === id)).toBe(true);
  });

  // ── PATCH /admin/feedback/bulk-upgrade — role matrix ───────────────────────

  it.each(ADMIN_DENIED)('denies %s PATCH /admin/feedback/bulk-upgrade with 403', async (role) => {
    const token = await loginAs(integration, role);
    const response = await request(integration.app.getHttpServer())
      .patch('/admin/feedback/bulk-upgrade')
      .set('Authorization', `Bearer ${token}`)
      .send({ ids: ['00000000-0000-4000-8000-000000000000'], doUpgrade: true });
    expect(response.status).toBe(403);
  });
});
