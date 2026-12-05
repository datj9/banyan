/**
 * Integration tests for `/admin/per-diem-rates` — GET + PATCH + role matrix.
 *
 * The role-route-matrix integration test probes GET `/admin/per-diem-rates`
 * automatically (via @RequiresRoute('admin.perDiemRates')). This file adds:
 *   - explicit role coverage on PATCH (method-level @Roles)
 *   - happy-path patch: amount, currency, active
 *   - 404 on unknown id
 *   - Validation: amount >= 0, currency must be ISO 4217
 *   - Note: no POST or DELETE endpoint in the controller
 *
 * Auth: GET inherits the RoutePermissionGuard only; PATCH requires
 * @Roles('hr','director','system_admin'). RoutePermissionGuard runs first and
 * strips director, so only hr + system_admin actually get in.
 *
 * Seed: no migration-time seed data, so beforeAll inserts one row directly
 * via Drizzle and cleans it up in afterAll.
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
import { perDiemRates } from '@/db/schema';
import type { AppRole } from '@/auth/auth.service';

interface PerDiemRate {
  id: string;
  kind: string;
  amount: number;
  currency: string;
  active: boolean;
}

interface ListResponse {
  rates: PerDiemRate[];
}

interface OneResponse {
  rate: PerDiemRate;
}

// RoutePermissionGuard allows hr + system_admin; director is blocked.
const WRITE_ALLOWED: readonly AppRole[] = ['hr', 'system_admin'];
const WRITE_DENIED: readonly AppRole[] = ['employee', 'manager', 'director', 'finance'];

describe('/admin/per-diem-rates — integration', () => {
  let container: ContainerHandle;
  let integration: IntegrationApp;
  let db: Db;
  let seededRateId: string;

  beforeAll(async () => {
    container = await startPostgresContainer();
    integration = await bootIntegrationApp(container);
    db = integration.app.get<Db>(DB);

    // Seed one per-diem rate for use in PATCH tests (no migration-time seed)
    const [row] = await db
      .insert(perDiemRates)
      .values({ kind: 'test_domestic_daily', amount: 100000, currency: 'IDR' })
      .returning();
    seededRateId = row.id;
  }, 120_000);

  afterAll(async () => {
    if (db && seededRateId) {
      await db.delete(perDiemRates).where(eq(perDiemRates.id, seededRateId));
    }
    if (integration) await shutdownIntegrationApp(integration);
    if (container) await stopPostgresContainer(container);
    resetAuthFixtureCache();
  });

  // ── Auth: unauth ────────────────────────────────────────────────────────────

  it('returns 401 when no Authorization header is sent', async () => {
    const response = await request(integration.app.getHttpServer()).get('/admin/per-diem-rates');
    expect(response.status).toBe(401);
  });

  // ── Happy path: list → patch ───────────────────────────────────────────────

  it('hr can list per-diem rates', async () => {
    const token = await loginAs(integration, 'hr');
    const res = await request(integration.app.getHttpServer())
      .get('/admin/per-diem-rates')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    const body = res.body as ListResponse;
    expect(body.rates).toBeInstanceOf(Array);
    expect(body.rates.length).toBeGreaterThan(0);
  });

  it('hr can patch amount, currency, and active on a per-diem rate', async () => {
    const token = await loginAs(integration, 'hr');

    // Patch amount
    const patchAmountRes = await request(integration.app.getHttpServer())
      .patch(`/admin/per-diem-rates/${seededRateId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: 200000 });
    expect(patchAmountRes.status).toBe(200);
    expect((patchAmountRes.body as OneResponse).rate.amount).toBe(200000);

    // Patch currency
    const patchCurrencyRes = await request(integration.app.getHttpServer())
      .patch(`/admin/per-diem-rates/${seededRateId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ currency: 'EUR' });
    expect(patchCurrencyRes.status).toBe(200);
    expect((patchCurrencyRes.body as OneResponse).rate.currency).toBe('EUR');

    // Patch active → false
    const patchActiveRes = await request(integration.app.getHttpServer())
      .patch(`/admin/per-diem-rates/${seededRateId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ active: false });
    expect(patchActiveRes.status).toBe(200);
    expect((patchActiveRes.body as OneResponse).rate.active).toBe(false);

    // Restore
    await request(integration.app.getHttpServer())
      .patch(`/admin/per-diem-rates/${seededRateId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: 100000, currency: 'IDR', active: true });
  });

  // ── Validation ─────────────────────────────────────────────────────────────

  it('returns 400 when amount is negative', async () => {
    const token = await loginAs(integration, 'hr');
    const res = await request(integration.app.getHttpServer())
      .patch(`/admin/per-diem-rates/${seededRateId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: -1 });
    expect(res.status).toBe(400);
  });

  it('returns 400 when currency is not ISO 4217', async () => {
    const token = await loginAs(integration, 'hr');
    const res = await request(integration.app.getHttpServer())
      .patch(`/admin/per-diem-rates/${seededRateId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ currency: 'not_iso' });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain('ISO 4217');
  });

  // ── Not found ───────────────────────────────────────────────────────────────

  it('returns 404 on PATCH for an unknown id', async () => {
    const token = await loginAs(integration, 'hr');
    const res = await request(integration.app.getHttpServer())
      .patch('/admin/per-diem-rates/00000000-0000-4000-8000-000000000000')
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: 100 });
    expect(res.status).toBe(404);
  });

  // ── Role matrix: PATCH ───────────────────────────────────────────────────────

  it.each(WRITE_ALLOWED)('allows %s to PATCH /admin/per-diem-rates/:id', async (role) => {
    const token = await loginAs(integration, role);
    const res = await request(integration.app.getHttpServer())
      .patch(`/admin/per-diem-rates/${seededRateId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: 12345 });
    expect(res.status).toBe(200);
  });

  it.each(WRITE_DENIED)('denies %s PATCH /admin/per-diem-rates/:id with 403', async (role) => {
    const token = await loginAs(integration, role);
    const res = await request(integration.app.getHttpServer())
      .patch('/admin/per-diem-rates/00000000-0000-4000-8000-000000000000')
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: 999 });
    expect(res.status).toBe(403);
  });
});
