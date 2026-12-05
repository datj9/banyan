/**
 * Integration tests for `/admin/job-grades` — CRUD + role matrix.
 *
 * The role-route-matrix integration test probes GET `/admin/job-grades`
 * automatically (via @RequiresRoute('admin.jobGrades')). This file adds:
 *   - explicit role coverage on POST / PATCH (method-level @Roles)
 *   - happy-path lifecycle: create → list → patch
 *   - duplicate code → 409 (DB unique constraint)
 *   - PATCH on unknown id → 404
 *   - Note: no DELETE endpoint in the controller (no soft-delete)
 *
 * Auth: GET inherits the RoutePermissionGuard only; POST/PATCH require
 * @Roles('hr','director','system_admin'). RoutePermissionGuard runs first and
 * strips director, so only hr + system_admin actually get in.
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
import { loginAs, resetAuthFixtureCache } from '@test/auth';
import type { AppRole } from '@/auth/auth.service';

interface JobGrade {
  id: string;
  code: string;
  name: string;
  category: string;
  sortOrder: number;
  active: boolean;
}

interface ListResponse {
  grades: JobGrade[];
}

interface OneResponse {
  grade: JobGrade;
}

// RoutePermissionGuard allows hr + system_admin; director is blocked.
const WRITE_ALLOWED: readonly AppRole[] = ['hr', 'system_admin'];
const WRITE_DENIED: readonly AppRole[] = ['employee', 'manager', 'director', 'finance'];

describe('/admin/job-grades — integration', () => {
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

  it('returns 401 when no Authorization header is sent', async () => {
    const response = await request(integration.app.getHttpServer()).get('/admin/job-grades');
    expect(response.status).toBe(401);
  });

  // ── Happy path: create → list → patch ────────────────────────────────────────

  it('hr can create, list, and patch a job grade', async () => {
    const token = await loginAs(integration, 'hr');
    const code = `L${Date.now()}`.slice(0, 20);

    // Create
    const createRes = await request(integration.app.getHttpServer())
      .post('/admin/job-grades')
      .set('Authorization', `Bearer ${token}`)
      .send({ code, name: 'Lead Engineer', category: 'Engineering', sortOrder: 5 });
    expect(createRes.status).toBe(201);
    const created = (createRes.body as OneResponse).grade;
    expect(created.code).toBe(code);
    expect(created.active).toBe(true);

    // List — new grade present
    const listRes = await request(integration.app.getHttpServer())
      .get('/admin/job-grades')
      .set('Authorization', `Bearer ${token}`);
    expect(listRes.status).toBe(200);
    const list = listRes.body as ListResponse;
    expect(list.grades.some((g) => g.id === created.id)).toBe(true);

    // Patch — rename, deactivate
    const patchRes = await request(integration.app.getHttpServer())
      .patch(`/admin/job-grades/${created.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Lead Engineer (updated)', active: false });
    expect(patchRes.status).toBe(200);
    const patched = (patchRes.body as OneResponse).grade;
    expect(patched.name).toBe('Lead Engineer (updated)');
    expect(patched.active).toBe(false);
  });

  // ── Duplicate code → 409 ─────────────────────────────────────────────────────
  // NOTE: job-grades.controller has no try/catch around the insert, so
  // duplicate code violations surface as unhandled 500 errors instead of 409.
  // Fix: wrap the insert in a try/catch and call isUniqueViolation
  // (from @/common/errors/pg-error) to emit ConflictException.

  it('returns 409 on duplicate code POST', async () => {
    const token = await loginAs(integration, 'hr');
    const code = `dup_grade_${Date.now()}`;

    const first = await request(integration.app.getHttpServer())
      .post('/admin/job-grades')
      .set('Authorization', `Bearer ${token}`)
      .send({ code, name: 'X', category: 'Y' });
    expect(first.status).toBe(201);

    const second = await request(integration.app.getHttpServer())
      .post('/admin/job-grades')
      .set('Authorization', `Bearer ${token}`)
      .send({ code, name: 'X', category: 'Y' });
    expect(second.status).toBe(409);
  });

  // ── Not found ───────────────────────────────────────────────────────────────

  it('returns 404 on PATCH for an unknown id', async () => {
    const token = await loginAs(integration, 'hr');
    const res = await request(integration.app.getHttpServer())
      .patch('/admin/job-grades/00000000-0000-4000-8000-000000000000')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Ghost' });
    expect(res.status).toBe(404);
  });

  // ── Role matrix: POST/PATCH denials ─────────────────────────────────────────

  it.each(WRITE_ALLOWED)('allows %s to POST /admin/job-grades', async (role) => {
    const token = await loginAs(integration, role);
    const res = await request(integration.app.getHttpServer())
      .post('/admin/job-grades')
      .set('Authorization', `Bearer ${token}`)
      .send({ code: `grade_${role}_${Date.now()}`, name: 'X', category: 'Y' });
    expect(res.status).toBe(201);
  });

  it.each(WRITE_DENIED)('denies %s POST /admin/job-grades with 403', async (role) => {
    const token = await loginAs(integration, role);
    const res = await request(integration.app.getHttpServer())
      .post('/admin/job-grades')
      .set('Authorization', `Bearer ${token}`)
      .send({ code: `denied_${role}_${Date.now()}`, name: 'X', category: 'Y' });
    expect(res.status).toBe(403);
  });

  it.each(WRITE_ALLOWED)('allows %s to PATCH /admin/job-grades/:id', async (role) => {
    const token = await loginAs(integration, role);
    const code = `patch_${role}_${Date.now()}`;

    const create = await request(integration.app.getHttpServer())
      .post('/admin/job-grades')
      .set('Authorization', `Bearer ${token}`)
      .send({ code, name: 'ToPatch', category: 'X' });
    expect(create.status).toBe(201);
    const id = (create.body as OneResponse).grade.id;

    const patch = await request(integration.app.getHttpServer())
      .patch(`/admin/job-grades/${id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Patched' });
    expect(patch.status).toBe(200);
  });

  it.each(WRITE_DENIED)('denies %s PATCH /admin/job-grades/:id with 403', async (role) => {
    const token = await loginAs(integration, role);
    const res = await request(integration.app.getHttpServer())
      .patch('/admin/job-grades/00000000-0000-4000-8000-000000000000')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Anything' });
    expect(res.status).toBe(403);
  });
});
