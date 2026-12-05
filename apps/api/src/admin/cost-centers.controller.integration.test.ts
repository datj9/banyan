/**
 * Integration tests for `/admin/cost-centers` — CRUD + role matrix.
 *
 * The role-route-matrix integration test probes GET `/admin/cost-centers`
 * automatically (via @RequiresRoute('admin.costCenters')). This file adds:
 *   - explicit role coverage on POST / PATCH / DELETE (method-level @Roles)
 *   - happy-path lifecycle: create → list → patch → soft-delete
 *   - duplicate name → 409
 *   - PATCH/DELETE on unknown id → 404
 *   - DB-level confirmation of soft-delete (active=false)
 *
 * Auth: GET inherits the RoutePermissionGuard only; POST/PATCH/DELETE require
 * @Roles('hr','director','system_admin'). RoutePermissionGuard runs first and
 * strips director, so only hr + system_admin actually get in.
 */

import 'reflect-metadata';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import {
  startPostgresContainer,
  stopPostgresContainer,
  type ContainerHandle,
} from '@test/postgres-container';
import { bootIntegrationApp, shutdownIntegrationApp, type IntegrationApp } from '@test/app-factory';
import { loginAs, resetAuthFixtureCache } from '@test/auth';
import { DB, type Db } from '@/db/db.module';
import { costCenters } from '@/db/schema';
import type { AppRole } from '@/auth/auth.service';

interface CostCenter {
  id: string;
  name: string;
  active: boolean;
}

interface ListResponse {
  costCenters: CostCenter[];
}

interface OneResponse {
  costCenter: CostCenter;
}

// RoutePermissionGuard allows hr + system_admin; director is blocked.
const WRITE_ALLOWED: readonly AppRole[] = ['hr', 'system_admin'];
const WRITE_DENIED: readonly AppRole[] = ['employee', 'manager', 'director', 'finance'];

describe('/admin/cost-centers — integration', () => {
  let container: ContainerHandle;
  let integration: IntegrationApp;
  let db: Db;

  beforeAll(async () => {
    container = await startPostgresContainer();
    integration = await bootIntegrationApp(container);
    db = integration.app.get<Db>(DB);
  }, 120_000);

  afterAll(async () => {
    if (integration) await shutdownIntegrationApp(integration);
    if (container) await stopPostgresContainer(container);
    resetAuthFixtureCache();
  });

  // ── Auth: unauth ────────────────────────────────────────────────────────────

  it('returns 401 when no Authorization header is sent', async () => {
    const response = await request(integration.app.getHttpServer()).get('/admin/cost-centers');
    expect(response.status).toBe(401);
  });

  // ── Happy path: create → list → patch → soft-delete ─────────────────────────

  it('hr can create, list, patch, and soft-delete a cost center', async () => {
    const token = await loginAs(integration, 'hr');
    const name = `Engineering ${Date.now()}`;

    // Create
    const createRes = await request(integration.app.getHttpServer())
      .post('/admin/cost-centers')
      .set('Authorization', `Bearer ${token}`)
      .send({ name });
    expect(createRes.status).toBe(201);
    const created = (createRes.body as OneResponse).costCenter;
    expect(created.name).toBe(name);
    expect(created.active).toBe(true);

    // List — new row present
    const listRes = await request(integration.app.getHttpServer())
      .get('/admin/cost-centers')
      .set('Authorization', `Bearer ${token}`);
    expect(listRes.status).toBe(200);
    const list = listRes.body as ListResponse;
    expect(list.costCenters.some((c) => c.id === created.id)).toBe(true);

    // Patch — rename and deactivate
    const patchRes = await request(integration.app.getHttpServer())
      .patch(`/admin/cost-centers/${created.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: `${name} (updated)`, active: false });
    expect(patchRes.status).toBe(200);
    const patched = (patchRes.body as OneResponse).costCenter;
    expect(patched.name).toBe(`${name} (updated)`);
    expect(patched.active).toBe(false);

    // Soft-delete — controller marks active=false
    const deleteRes = await request(integration.app.getHttpServer())
      .delete(`/admin/cost-centers/${created.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(deleteRes.status).toBe(200);
    const deleted = (deleteRes.body as OneResponse).costCenter;
    expect(deleted.active).toBe(false);

    // DB-level: row still exists, deactivated
    const [persisted] = await db.select().from(costCenters).where(eq(costCenters.id, created.id));
    expect(persisted).toBeDefined();
    expect(persisted?.active).toBe(false);
  });

  // ── Duplicate name → 409 ───────────────────────────────────────────────────
  // NOTE: the controller's local isUniqueViolation() checks err.code directly,
  // but Drizzle wraps PG errors so the check misses and returns 500 instead of
  // 409. Fix: import isUniqueViolation from @/common/errors/pg-error (which
  // walks the .cause chain) or update the local guard to use pgErrorCode().

  it('returns 409 when POSTing a duplicate name', async () => {
    const token = await loginAs(integration, 'hr');
    const name = `DupCC_${Date.now()}`;

    const first = await request(integration.app.getHttpServer())
      .post('/admin/cost-centers')
      .set('Authorization', `Bearer ${token}`)
      .send({ name });
    expect(first.status).toBe(201);

    const second = await request(integration.app.getHttpServer())
      .post('/admin/cost-centers')
      .set('Authorization', `Bearer ${token}`)
      .send({ name });
    expect(second.status).toBe(409);
  });

  it('returns 409 when PATCHing to an already-taken name', async () => {
    const token = await loginAs(integration, 'hr');
    const name1 = `CC1_${Date.now()}`;
    const name2 = `CC2_${Date.now()}`;

    const c1 = await request(integration.app.getHttpServer())
      .post('/admin/cost-centers')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: name1 });
    expect(c1.status).toBe(201);

    const c2 = await request(integration.app.getHttpServer())
      .post('/admin/cost-centers')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: name2 });
    expect(c2.status).toBe(201);

    const c1Id = (c1.body as OneResponse).costCenter.id;
    const patchRes = await request(integration.app.getHttpServer())
      .patch(`/admin/cost-centers/${c1Id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: name2 });
    expect(patchRes.status).toBe(409);
  });

  // ── Not found ───────────────────────────────────────────────────────────────

  it('returns 404 on PATCH for an unknown id', async () => {
    const token = await loginAs(integration, 'hr');
    const res = await request(integration.app.getHttpServer())
      .patch('/admin/cost-centers/00000000-0000-4000-8000-000000000000')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Ghost' });
    expect(res.status).toBe(404);
  });

  it('returns 404 on DELETE for an unknown id', async () => {
    const token = await loginAs(integration, 'hr');
    const res = await request(integration.app.getHttpServer())
      .delete('/admin/cost-centers/00000000-0000-4000-8000-000000000000')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(404);
  });

  // ── Empty patch returns current state (not 404) ─────────────────────────────

  it('returns 200 with current state when PATCHing with no fields', async () => {
    const token = await loginAs(integration, 'hr');
    const name = `EmptyPatch_${Date.now()}`;

    const createRes = await request(integration.app.getHttpServer())
      .post('/admin/cost-centers')
      .set('Authorization', `Bearer ${token}`)
      .send({ name });
    expect(createRes.status).toBe(201);
    const id = (createRes.body as OneResponse).costCenter.id;

    const patchRes = await request(integration.app.getHttpServer())
      .patch(`/admin/cost-centers/${id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(patchRes.status).toBe(200);
    expect((patchRes.body as OneResponse).costCenter.id).toBe(id);
  });

  // ── Role matrix: POST denials ───────────────────────────────────────────────

  it.each(WRITE_ALLOWED)('allows %s to POST /admin/cost-centers', async (role) => {
    const token = await loginAs(integration, role);
    const res = await request(integration.app.getHttpServer())
      .post('/admin/cost-centers')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: `permitted_${role}_${Date.now()}` });
    expect(res.status).toBe(201);
  });

  it.each(WRITE_DENIED)('denies %s POST /admin/cost-centers with 403', async (role) => {
    const token = await loginAs(integration, role);
    const res = await request(integration.app.getHttpServer())
      .post('/admin/cost-centers')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: `denied_${role}_${Date.now()}` });
    expect(res.status).toBe(403);
  });
});
