/**
 * Integration test — GET /lookups/cost-centers and /lookups/claim-categories.
 *
 * These read-only endpoints exist so non-admin roles (employee, manager,
 * finance, director) can populate a reimbursement claim with the same
 * reference data HR maintains. Before they existed, the reimbursement screen
 * called /admin/cost-centers and /admin/claim-categories directly, which
 * triggered a 403 from RoutePermissionGuard for every role outside
 * hr/system_admin.
 *
 * Run: pnpm -F api test:integration -- lookups.controller.integration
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
import { loginAs, resetAuthFixtureCache, ALL_TEST_ROLES } from '@test/auth';
import { DB, type Db } from '@/db/db.module';
import { costCenters, claimCategories, perDiemRates } from '@/db/schema';

interface CostCenterRow {
  id: string;
  name: string;
  active: boolean;
}

interface ClaimCategoryRow {
  id: string;
  code: string;
  nameEn: string;
  nameId: string;
  color: string;
  sortOrder: number;
  active: boolean;
}

interface PerDiemRateRow {
  id: string;
  kind: string;
  amount: number;
  currency: string;
  active: boolean;
}

describe('GET /lookups — reference data for any authenticated role', () => {
  let container: ContainerHandle;
  let integration: IntegrationApp;
  let db: Db;

  beforeAll(async () => {
    container = await startPostgresContainer();
    integration = await bootIntegrationApp(container);
    db = integration.app.get<Db>(DB);

    // Seed one of each — controllers list whatever rows exist.
    await db.insert(costCenters).values({ name: 'Engineering', active: true });
    await db
      .insert(claimCategories)
      .values({ code: 'meals', nameEn: 'Meals', nameId: 'Makan', color: '#22c55e' });
    await db
      .insert(perDiemRates)
      .values({ kind: 'domestic_daily', amount: 500_000, currency: 'IDR' });
  }, 120_000);

  afterAll(async () => {
    if (integration) await shutdownIntegrationApp(integration);
    if (container) await stopPostgresContainer(container);
    resetAuthFixtureCache();
  });

  it.each(ALL_TEST_ROLES)(
    '%s role can list cost-centers via /lookups/cost-centers',
    async (role) => {
      const token = await loginAs(integration, role);

      const res = await request(integration.app.getHttpServer())
        .get('/lookups/cost-centers')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const body = res.body as { costCenters: CostCenterRow[] };
      expect(Array.isArray(body.costCenters)).toBe(true);
      expect(body.costCenters.length).toBeGreaterThan(0);
      expect(body.costCenters[0]).toMatchObject({
        name: expect.any(String),
        active: expect.any(Boolean),
      });
    },
  );

  it.each(ALL_TEST_ROLES)(
    '%s role can list claim-categories via /lookups/claim-categories',
    async (role) => {
      const token = await loginAs(integration, role);

      const res = await request(integration.app.getHttpServer())
        .get('/lookups/claim-categories')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const body = res.body as { categories: ClaimCategoryRow[] };
      expect(Array.isArray(body.categories)).toBe(true);
      expect(body.categories.length).toBeGreaterThan(0);
      expect(body.categories[0]).toMatchObject({
        code: expect.any(String),
        nameEn: expect.any(String),
        nameId: expect.any(String),
      });
    },
  );

  it.each(ALL_TEST_ROLES)(
    '%s role can list per-diem-rates via /lookups/per-diem-rates',
    async (role) => {
      const token = await loginAs(integration, role);

      const res = await request(integration.app.getHttpServer())
        .get('/lookups/per-diem-rates')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const body = res.body as { rates: PerDiemRateRow[] };
      expect(Array.isArray(body.rates)).toBe(true);
      expect(body.rates.length).toBeGreaterThan(0);
      expect(body.rates[0]).toMatchObject({
        kind: expect.any(String),
        amount: expect.any(Number),
        currency: expect.any(String),
      });
    },
  );

  // Regression guard: prove the admin endpoints stay locked. If a future
  // refactor lets non-admin roles through, the existing client should route
  // through /lookups, not the admin routes.
  it.each(['employee', 'manager', 'finance', 'director'] as const)(
    '%s role is still blocked on /admin/cost-centers',
    async (role) => {
      const token = await loginAs(integration, role);
      await request(integration.app.getHttpServer())
        .get('/admin/cost-centers')
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
    },
  );

  it.each(['employee', 'manager', 'finance', 'director'] as const)(
    '%s role is still blocked on /admin/claim-categories',
    async (role) => {
      const token = await loginAs(integration, role);
      await request(integration.app.getHttpServer())
        .get('/admin/claim-categories')
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
    },
  );

  it.each(['employee', 'manager', 'finance', 'director'] as const)(
    '%s role is still blocked on /admin/per-diem-rates',
    async (role) => {
      const token = await loginAs(integration, role);
      await request(integration.app.getHttpServer())
        .get('/admin/per-diem-rates')
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
    },
  );

  it('rejects unauthenticated requests with 401', async () => {
    await request(integration.app.getHttpServer()).get('/lookups/cost-centers').expect(401);
    await request(integration.app.getHttpServer()).get('/lookups/claim-categories').expect(401);
    await request(integration.app.getHttpServer()).get('/lookups/per-diem-rates').expect(401);
  });
});
