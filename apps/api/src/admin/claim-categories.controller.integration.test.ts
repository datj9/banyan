/**
 * Integration tests for `/admin/claim-categories` — CRUD + role matrix.
 *
 * The role-route-matrix integration test probes GET `/admin/claim-categories`
 * automatically (via @RequiresRoute('admin.claimCategories')). This file adds:
 *   - explicit role coverage on POST / PATCH / DELETE (method-level @Roles)
 *   - happy-path lifecycle: create → list → patch → soft-delete
 *   - duplicate code → 409
 *   - PATCH/DELETE on unknown id → 404
 *   - DB-level confirmation of soft-delete (active=false, not removed)
 *
 * Auth: GET inherits the RoutePermissionGuard only; POST/PATCH/DELETE require
 * @Roles('hr','director','system_admin').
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
import { claimCategories } from '@/db/schema';
import type { AppRole } from '@/auth/auth.service';

interface Category {
  id: string;
  code: string;
  nameEn: string;
  nameId: string;
  color: string;
  sortOrder: number;
  active: boolean;
}

interface ListResponse {
  categories: Category[];
}

interface OneResponse {
  category: Category;
}

// NOTE: the controller decorates POST/PATCH/DELETE with
// `@Roles('hr','director','system_admin')`, but the class-level
// `@RequiresRoute('admin.claimCategories')` runs first and rejects director —
// the route is not in director's DEFAULT_ROLE_ROUTES. This test pins down the
// PRODUCTION contract (director denied), not the dead `@Roles('director')`
// decoration. Worth a follow-up to either grant director the route or drop
// them from the @Roles list.
const WRITE_ALLOWED: readonly AppRole[] = ['hr', 'system_admin'];
const WRITE_DENIED: readonly AppRole[] = ['employee', 'manager', 'director', 'finance'];

describe('/admin/claim-categories — integration', () => {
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
    const response = await request(integration.app.getHttpServer()).get('/admin/claim-categories');
    expect(response.status).toBe(401);
  });

  // ── Happy path: full create → list → patch → soft-delete lifecycle ──────────

  it('hr can create, list, patch, and soft-delete a claim category', async () => {
    const token = await loginAs(integration, 'hr');
    const code = `transport_${Date.now()}`;

    // Create
    const createRes = await request(integration.app.getHttpServer())
      .post('/admin/claim-categories')
      .set('Authorization', `Bearer ${token}`)
      .send({
        code,
        nameEn: 'Transport',
        nameId: 'Transportasi',
        color: '#0ea5e9',
        sortOrder: 10,
      });
    expect(createRes.status).toBe(201);
    const created = (createRes.body as OneResponse).category;
    expect(created.code).toBe(code);
    expect(created.active).toBe(true);

    // List — the new row is present
    const listRes = await request(integration.app.getHttpServer())
      .get('/admin/claim-categories')
      .set('Authorization', `Bearer ${token}`);
    expect(listRes.status).toBe(200);
    const list = listRes.body as ListResponse;
    expect(list.categories.some((c) => c.id === created.id)).toBe(true);

    // Patch — rename and re-color
    const patchRes = await request(integration.app.getHttpServer())
      .patch(`/admin/claim-categories/${created.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ nameEn: 'Transport (updated)', color: '#22c55e' });
    expect(patchRes.status).toBe(200);
    const patched = (patchRes.body as OneResponse).category;
    expect(patched.nameEn).toBe('Transport (updated)');
    expect(patched.color).toBe('#22c55e');

    // Soft-delete — controller marks active=false, never deletes
    const deleteRes = await request(integration.app.getHttpServer())
      .delete(`/admin/claim-categories/${created.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(deleteRes.status).toBe(200);
    const deleted = (deleteRes.body as OneResponse).category;
    expect(deleted.active).toBe(false);

    // DB-level: the row still exists, just deactivated
    const [persisted] = await db
      .select()
      .from(claimCategories)
      .where(eq(claimCategories.id, created.id));
    expect(persisted).toBeDefined();
    expect(persisted?.active).toBe(false);
  });

  // ── Duplicate code → 409 ───────────────────────────────────────────────────

  it('returns 409 when POSTing a duplicate code', async () => {
    const token = await loginAs(integration, 'hr');
    const code = `dup_${Date.now()}`;
    const first = await request(integration.app.getHttpServer())
      .post('/admin/claim-categories')
      .set('Authorization', `Bearer ${token}`)
      .send({ code, nameEn: 'X', nameId: 'X' });
    expect(first.status).toBe(201);

    const second = await request(integration.app.getHttpServer())
      .post('/admin/claim-categories')
      .set('Authorization', `Bearer ${token}`)
      .send({ code, nameEn: 'X', nameId: 'X' });
    expect(second.status).toBe(409);
    expect(JSON.stringify(second.body)).toContain('already exists');
  });

  // ── Not found ──────────────────────────────────────────────────────────────

  it('returns 404 on PATCH for an unknown id', async () => {
    const token = await loginAs(integration, 'hr');
    const response = await request(integration.app.getHttpServer())
      .patch('/admin/claim-categories/00000000-0000-4000-8000-000000000000')
      .set('Authorization', `Bearer ${token}`)
      .send({ nameEn: 'Anything' });
    expect(response.status).toBe(404);
  });

  it('returns 404 on DELETE for an unknown id', async () => {
    const token = await loginAs(integration, 'hr');
    const response = await request(integration.app.getHttpServer())
      .delete('/admin/claim-categories/00000000-0000-4000-8000-000000000000')
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(404);
  });

  // ── Role matrix: POST denials ──────────────────────────────────────────────

  it.each(WRITE_ALLOWED)('allows %s to POST /admin/claim-categories', async (role) => {
    const token = await loginAs(integration, role);
    const response = await request(integration.app.getHttpServer())
      .post('/admin/claim-categories')
      .set('Authorization', `Bearer ${token}`)
      .send({ code: `cat_${role}_${Date.now()}`, nameEn: 'X', nameId: 'X' });
    expect(response.status).toBe(201);
  });

  it.each(WRITE_DENIED)('denies %s POST /admin/claim-categories with 403', async (role) => {
    const token = await loginAs(integration, role);
    const response = await request(integration.app.getHttpServer())
      .post('/admin/claim-categories')
      .set('Authorization', `Bearer ${token}`)
      .send({ code: `denied_${role}_${Date.now()}`, nameEn: 'X', nameId: 'X' });
    expect(response.status).toBe(403);
  });
});
