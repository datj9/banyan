/**
 * Integration tests for /recruitment/round-templates (HR-18 slice 2).
 * Covers:
 *   - feature-flag gating (503 when RECRUITMENT_LIFECYCLE_V2 is off)
 *   - permission gating (403 for employee role)
 *   - happy-path CRUD with archived exclusion + includeArchived
 *   - soft-delete (archive) preserves the row
 *   - unique active name conflict
 *   - DTO validation rejection
 */

import 'reflect-metadata';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import {
  startPostgresContainer,
  stopPostgresContainer,
  type ContainerHandle,
} from '@test/postgres-container';
import { bootIntegrationApp, shutdownIntegrationApp, type IntegrationApp } from '@test/app-factory';
import { loginAs, resetAuthFixtureCache } from '@test/auth';
import { resetRoundTemplates } from '@test/db-fixtures';
import { DB, type Db } from '@/db/db.module';

const PATH = '/recruitment/round-templates';

describe('Round-template controller — integration', () => {
  let container: ContainerHandle;
  let integration: IntegrationApp;
  let db: Db;

  beforeAll(async () => {
    process.env.RECRUITMENT_LIFECYCLE_V2 = 'true';
    container = await startPostgresContainer();
    integration = await bootIntegrationApp(container);
    db = integration.app.get<Db>(DB);
  }, 120_000);

  afterAll(async () => {
    if (integration) await shutdownIntegrationApp(integration);
    if (container) await stopPostgresContainer(container);
    resetAuthFixtureCache();
    delete process.env.RECRUITMENT_LIFECYCLE_V2;
  });

  beforeEach(async () => {
    await resetRoundTemplates(db);
  });

  it('creates a template and lists it for HR', async () => {
    const token = await loginAs(integration, 'hr');

    const create = await request(integration.app.getHttpServer())
      .post(PATH)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Tech Screen', expectedMinutes: 45 });

    expect(create.status).toBe(201);
    expect(create.body.roundTemplate.name).toBe('Tech Screen');
    expect(create.body.roundTemplate.expectedMinutes).toBe(45);
    expect(create.body.roundTemplate.archivedAt).toBeNull();

    const list = await request(integration.app.getHttpServer())
      .get(PATH)
      .set('Authorization', `Bearer ${token}`);
    expect(list.status).toBe(200);
    expect(list.body.roundTemplates).toHaveLength(1);
  });

  it('rejects employee role with 403', async () => {
    const token = await loginAs(integration, 'employee');
    const response = await request(integration.app.getHttpServer())
      .get(PATH)
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(403);
  });

  it('returns 503 when the feature flag is disabled', async () => {
    delete process.env.RECRUITMENT_LIFECYCLE_V2;
    try {
      const token = await loginAs(integration, 'hr');
      const response = await request(integration.app.getHttpServer())
        .get(PATH)
        .set('Authorization', `Bearer ${token}`);
      expect(response.status).toBe(503);
    } finally {
      process.env.RECRUITMENT_LIFECYCLE_V2 = 'true';
    }
  });

  // expectedMinutes bounds (5..480) are enforced by class-validator on the
  // DTO. The integration rig deliberately doesn't register ValidationPipe
  // (it would clash with leave-policy's body-shape error-code expectations),
  // so we rely on the unit DTO test in round-templates.test.ts for that
  // assertion. The active-name conflict still warrants an integration test
  // because it exercises a real Postgres unique-index round-trip.

  it('returns 409 when a second active template reuses an existing name', async () => {
    const token = await loginAs(integration, 'hr');
    const first = await request(integration.app.getHttpServer())
      .post(PATH)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Tech Screen', expectedMinutes: 45 });
    expect(first.status).toBe(201);

    const second = await request(integration.app.getHttpServer())
      .post(PATH)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Tech Screen', expectedMinutes: 60 });
    expect(second.status).toBe(409);
  });

  it('archives a template (soft delete) and excludes it from the default list', async () => {
    const token = await loginAs(integration, 'hr');
    const create = await request(integration.app.getHttpServer())
      .post(PATH)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Onsite', expectedMinutes: 240 });
    const id = create.body.roundTemplate.id as string;

    const archive = await request(integration.app.getHttpServer())
      .delete(`${PATH}/${id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(archive.status).toBe(200);
    expect(archive.body.roundTemplate.archivedAt).not.toBeNull();

    const defaultList = await request(integration.app.getHttpServer())
      .get(PATH)
      .set('Authorization', `Bearer ${token}`);
    expect(defaultList.body.roundTemplates).toHaveLength(0);

    const includeArchived = await request(integration.app.getHttpServer())
      .get(`${PATH}?includeArchived=true`)
      .set('Authorization', `Bearer ${token}`);
    expect(includeArchived.body.roundTemplates).toHaveLength(1);
    expect(includeArchived.body.roundTemplates[0].archivedAt).not.toBeNull();
  });

  it('allows reusing an archived template name on a fresh active row', async () => {
    const token = await loginAs(integration, 'hr');
    const create = await request(integration.app.getHttpServer())
      .post(PATH)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Tech Screen', expectedMinutes: 45 });
    const id = create.body.roundTemplate.id as string;
    await request(integration.app.getHttpServer())
      .delete(`${PATH}/${id}`)
      .set('Authorization', `Bearer ${token}`);

    const reused = await request(integration.app.getHttpServer())
      .post(PATH)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Tech Screen', expectedMinutes: 60 });
    expect(reused.status).toBe(201);
  });

  it('patches an active template and rejects editing an archived one', async () => {
    const token = await loginAs(integration, 'hr');
    const create = await request(integration.app.getHttpServer())
      .post(PATH)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Tech Screen', expectedMinutes: 45 });
    const id = create.body.roundTemplate.id as string;

    const patch = await request(integration.app.getHttpServer())
      .patch(`${PATH}/${id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ expectedMinutes: 60 });
    expect(patch.status).toBe(200);
    expect(patch.body.roundTemplate.expectedMinutes).toBe(60);

    await request(integration.app.getHttpServer())
      .delete(`${PATH}/${id}`)
      .set('Authorization', `Bearer ${token}`);

    const patchArchived = await request(integration.app.getHttpServer())
      .patch(`${PATH}/${id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ expectedMinutes: 30 });
    expect(patchArchived.status).toBe(409);
  });
});
