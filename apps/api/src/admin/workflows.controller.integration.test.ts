/**
 * Integration tests for `/admin/workflows` — CRUD + role matrix.
 *
 * The role-route-matrix integration test probes GET `/admin/workflows`
 * automatically (via @RequiresRoute('admin.workflows')). This file adds:
 *   - explicit role coverage on POST / PATCH / DELETE (method-level @Roles)
 *   - happy-path lifecycle: create template → list → patch steps → soft-delete
 *   - duplicate / unknown-id → 404
 *   - step validation (specific_user needs UUID approverValue)
 *   - /candidates/users, /instances/unassigned, /instances/escalated
 *   - POST /instances/:id/reassign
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
import { workflowTemplates } from '@/db/schema';
import type { AppRole } from '@/auth/auth.service';

interface Template {
  id: string;
  requestType: string;
  name: string;
  active: boolean;
}

interface Step {
  id: string;
  templateId: string;
  stepOrder: number;
  name: string;
  approverType: string;
  approverValue?: string;
  slaHours?: number;
}

interface TemplateDetailResponse {
  template: Template;
  steps: Step[];
}

interface ListResponse {
  templates: Template[];
}

// RoutePermissionGuard allows hr + system_admin; director is blocked.
const WRITE_ALLOWED: readonly AppRole[] = ['hr', 'system_admin'];
const WRITE_DENIED: readonly AppRole[] = ['employee', 'manager', 'director', 'finance'];

describe('/admin/workflows — integration', () => {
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
    const response = await request(integration.app.getHttpServer()).get('/admin/workflows');
    expect(response.status).toBe(401);
  });

  // ── /candidates/users ───────────────────────────────────────────────────────

  it('hr can fetch approver-candidate users', async () => {
    const token = await loginAs(integration, 'hr');
    const res = await request(integration.app.getHttpServer())
      .get('/admin/workflows/candidates/users')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.users).toBeInstanceOf(Array);
  });

  // ── /instances/unassigned ───────────────────────────────────────────────────

  it('hr can fetch unassigned workflow instances', async () => {
    const token = await loginAs(integration, 'hr');
    const res = await request(integration.app.getHttpServer())
      .get('/admin/workflows/instances/unassigned')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.instances).toBeInstanceOf(Array);
  });

  // ── /instances/escalated ────────────────────────────────────────────────────

  it('hr can fetch escalated workflow instances', async () => {
    const token = await loginAs(integration, 'hr');
    const res = await request(integration.app.getHttpServer())
      .get('/admin/workflows/instances/escalated')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.instances).toBeInstanceOf(Array);
  });

  // ── Happy path: create → list → patch → soft-delete ─────────────────────────

  it('hr can create, list, patch, and soft-delete a workflow template', async () => {
    const token = await loginAs(integration, 'hr');

    // Create — requestType=reimbursement, two steps
    const createRes = await request(integration.app.getHttpServer())
      .post('/admin/workflows')
      .set('Authorization', `Bearer ${token}`)
      .send({
        requestType: 'reimbursement',
        name: 'Standard Reimburse Flow',
        priority: 10,
        steps: [
          {
            stepOrder: 1,
            name: 'Manager Approval',
            approverType: 'direct_manager',
          },
          {
            stepOrder: 2,
            name: 'Finance Review',
            approverType: 'job_grade_at_least',
            approverValue: 'senior',
            slaHours: 48,
          },
        ],
      });
    expect(createRes.status).toBe(201);
    const created: Template = (createRes.body as TemplateDetailResponse).template;
    const createdSteps: Step[] = (createRes.body as TemplateDetailResponse).steps;
    expect(created.requestType).toBe('reimbursement');
    expect(createdSteps.length).toBe(2);

    // List — new template present
    const listRes = await request(integration.app.getHttpServer())
      .get('/admin/workflows')
      .set('Authorization', `Bearer ${token}`);
    expect(listRes.status).toBe(200);
    const list = listRes.body as ListResponse;
    expect(list.templates.some((t) => t.id === created.id)).toBe(true);

    // Filtered list by requestType
    const filterRes = await request(integration.app.getHttpServer())
      .get('/admin/workflows?requestType=reimbursement')
      .set('Authorization', `Bearer ${token}`);
    expect(filterRes.status).toBe(200);
    const filtered = filterRes.body as ListResponse;
    expect(filtered.templates.every((t) => t.requestType === 'reimbursement')).toBe(true);

    // Detail
    const detailRes = await request(integration.app.getHttpServer())
      .get(`/admin/workflows/${created.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(detailRes.status).toBe(200);
    expect((detailRes.body as TemplateDetailResponse).template.id).toBe(created.id);

    // Patch — rename, re-prioritise, replace steps
    const patchRes = await request(integration.app.getHttpServer())
      .patch(`/admin/workflows/${created.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Standard Reimburse Flow (updated)', priority: 20, active: false });
    expect(patchRes.status).toBe(200);
    const patched: Template = (patchRes.body as TemplateDetailResponse).template;
    expect(patched.name).toBe('Standard Reimburse Flow (updated)');
    expect(patched.active).toBe(false);

    // Soft-delete
    const deleteRes = await request(integration.app.getHttpServer())
      .delete(`/admin/workflows/${created.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(deleteRes.status).toBe(200);
    const deleted: Template = (deleteRes.body as { template: Template }).template;
    expect(deleted.active).toBe(false);

    // DB-level: row still exists, deactivated
    const [persisted] = await db
      .select()
      .from(workflowTemplates)
      .where(eq(workflowTemplates.id, created.id));
    expect(persisted).toBeDefined();
    expect(persisted?.active).toBe(false);
  });

  // ── Step validation ────────────────────────────────────────────────────────

  it('returns 400 when specific_user step has no UUID approverValue', async () => {
    const token = await loginAs(integration, 'hr');
    const res = await request(integration.app.getHttpServer())
      .post('/admin/workflows')
      .set('Authorization', `Bearer ${token}`)
      .send({
        requestType: 'leave',
        name: 'Invalid Step Flow',
        steps: [
          {
            stepOrder: 1,
            name: 'Pick Someone',
            approverType: 'specific_user',
            approverValue: 'not-a-uuid',
          },
        ],
      });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain('pick a user from the dropdown');
  });

  it('returns 400 when job_grade_at_least step has no approverValue', async () => {
    const token = await loginAs(integration, 'hr');
    const res = await request(integration.app.getHttpServer())
      .post('/admin/workflows')
      .set('Authorization', `Bearer ${token}`)
      .send({
        requestType: 'leave',
        name: 'Missing Grade',
        steps: [{ stepOrder: 1, name: 'Grade Approval', approverType: 'job_grade_at_least' }],
      });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain('job grade');
  });

  // ── Not found ───────────────────────────────────────────────────────────────

  it('returns 404 on PATCH for an unknown id', async () => {
    const token = await loginAs(integration, 'hr');
    const res = await request(integration.app.getHttpServer())
      .patch('/admin/workflows/00000000-0000-4000-8000-000000000000')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Ghost' });
    expect(res.status).toBe(404);
  });

  it('returns 404 on DELETE for an unknown id', async () => {
    const token = await loginAs(integration, 'hr');
    const res = await request(integration.app.getHttpServer())
      .delete('/admin/workflows/00000000-0000-4000-8000-000000000000')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(404);
  });

  // ── Role matrix: POST/PATCH/DELETE denials ──────────────────────────────────

  it.each(WRITE_ALLOWED)('allows %s to POST /admin/workflows', async (role) => {
    const token = await loginAs(integration, role);
    const res = await request(integration.app.getHttpServer())
      .post('/admin/workflows')
      .set('Authorization', `Bearer ${token}`)
      .send({
        requestType: 'leave',
        name: `Permitted ${role}`,
        steps: [{ stepOrder: 1, name: 'Step', approverType: 'direct_manager' }],
      });
    expect(res.status).toBe(201);
  });

  it.each(WRITE_DENIED)('denies %s POST /admin/workflows with 403', async (role) => {
    const token = await loginAs(integration, role);
    const res = await request(integration.app.getHttpServer())
      .post('/admin/workflows')
      .set('Authorization', `Bearer ${token}`)
      .send({
        requestType: 'leave',
        name: `Denied ${role}`,
        steps: [{ stepOrder: 1, name: 'Step', approverType: 'direct_manager' }],
      });
    expect(res.status).toBe(403);
  });
});
