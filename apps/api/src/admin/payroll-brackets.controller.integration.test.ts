/**
 * Integration tests for `/admin/payroll/brackets` — list, history, and create.
 *
 * The role-route-matrix integration test already probes the first GET of every
 * @RequiresRoute controller. PayrollBracketsController's first @Get(@Query) is
 * `/admin/payroll/brackets` which requires a `country` query param — the matrix
 * hits it without one and accepts any non-403 status for allowed roles. This
 * file adds:
 *   - role matrix for the explicit list endpoint with `country=ID`
 *   - happy-path POST create persists to `tax_brackets`
 *   - BadRequest paths (missing country, unsorted rows)
 *   - history endpoint returns empty array for unknown code
 *
 * Auth contract: `@Roles('hr','system_admin')` + `@RequiresRoute('admin.payroll.brackets')`.
 * Allowed roles: hr, system_admin. Denied: employee, manager, director, finance.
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
import { taxBrackets } from '@/db/schema';
import type { AppRole } from '@/auth/auth.service';

interface BracketRow {
  threshold: number;
  rate: number;
}

interface Bracket {
  id: string;
  code: string;
  countryCode: string;
  kind: 'marginal' | 'flat';
  effectiveFrom: string;
  rows: BracketRow[];
}

interface ListResponse {
  brackets: Bracket[];
}

interface CreateResponse {
  bracket: Bracket;
}

interface HistoryResponse {
  rows: Bracket[];
}

const ALLOWED: readonly AppRole[] = ['hr', 'system_admin'];
const DENIED: readonly AppRole[] = ['employee', 'manager', 'director', 'finance'];

describe('/admin/payroll/brackets — integration', () => {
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
    const response = await request(integration.app.getHttpServer()).get(
      '/admin/payroll/brackets?country=ID',
    );
    expect(response.status).toBe(401);
  });

  // ── Role matrix: list (GET ?country) ────────────────────────────────────────

  it.each(ALLOWED)('allows %s to GET /admin/payroll/brackets?country=ID', async (role) => {
    const token = await loginAs(integration, role);
    const response = await request(integration.app.getHttpServer())
      .get('/admin/payroll/brackets?country=ID')
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(200);
    const body = response.body as ListResponse;
    expect(Array.isArray(body.brackets)).toBe(true);
  });

  it.each(DENIED)('denies %s GET /admin/payroll/brackets?country=ID with 403', async (role) => {
    const token = await loginAs(integration, role);
    const response = await request(integration.app.getHttpServer())
      .get('/admin/payroll/brackets?country=ID')
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(403);
  });

  // ── BadRequest: missing country query param ─────────────────────────────────

  it('returns 400 when country query param is missing', async () => {
    const token = await loginAs(integration, 'hr');
    const response = await request(integration.app.getHttpServer())
      .get('/admin/payroll/brackets')
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(400);
  });

  // ── Happy path: POST creates a row ─────────────────────────────────────────

  it('allows hr to POST /admin/payroll/brackets and persists the row', async () => {
    const token = await loginAs(integration, 'hr');
    const code = `pph21_${Date.now()}`;
    const response = await request(integration.app.getHttpServer())
      .post('/admin/payroll/brackets')
      .set('Authorization', `Bearer ${token}`)
      .send({
        code,
        countryCode: 'id', // lowercase — controller uppercases it
        kind: 'marginal',
        effectiveFrom: '2026-01-01',
        rows: [
          { threshold: 0, rate: 0.05 },
          { threshold: 60_000_000, rate: 0.15 },
          { threshold: 250_000_000, rate: 0.25 },
        ],
      });

    expect(response.status).toBe(201);
    const body = response.body as CreateResponse;
    expect(body.bracket.code).toBe(code);
    expect(body.bracket.countryCode).toBe('ID');
    expect(body.bracket.kind).toBe('marginal');
    expect(body.bracket.rows).toHaveLength(3);

    // DB-level confirmation
    const [persisted] = await db.select().from(taxBrackets).where(eq(taxBrackets.code, code));
    expect(persisted).toBeDefined();
    expect(persisted?.countryCode).toBe('ID');
  });

  // ── BadRequest: unsorted rows ──────────────────────────────────────────────

  it('returns 400 when POST rows are not sorted ascending by threshold', async () => {
    const token = await loginAs(integration, 'hr');
    const response = await request(integration.app.getHttpServer())
      .post('/admin/payroll/brackets')
      .set('Authorization', `Bearer ${token}`)
      .send({
        code: `pph_unsorted_${Date.now()}`,
        countryCode: 'ID',
        kind: 'marginal',
        effectiveFrom: '2026-01-01',
        rows: [
          { threshold: 0, rate: 0.05 },
          { threshold: 250_000_000, rate: 0.25 },
          { threshold: 60_000_000, rate: 0.15 }, // out of order
        ],
      });
    expect(response.status).toBe(400);
    expect(JSON.stringify(response.body)).toContain('sorted ascending');
  });

  // ── Role matrix: POST denials ──────────────────────────────────────────────

  it.each(DENIED)('denies %s POST /admin/payroll/brackets with 403', async (role) => {
    const token = await loginAs(integration, role);
    const response = await request(integration.app.getHttpServer())
      .post('/admin/payroll/brackets')
      .set('Authorization', `Bearer ${token}`)
      .send({
        code: `denied_${role}_${Date.now()}`,
        countryCode: 'ID',
        kind: 'flat',
        effectiveFrom: '2026-01-01',
        rows: [{ threshold: 0, rate: 0.1 }],
      });
    expect(response.status).toBe(403);
  });

  // ── History endpoint ───────────────────────────────────────────────────────

  it('GET /admin/payroll/brackets/:code/history returns empty rows for unknown code', async () => {
    const token = await loginAs(integration, 'hr');
    const response = await request(integration.app.getHttpServer())
      .get('/admin/payroll/brackets/does-not-exist-zzz/history')
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(200);
    const body = response.body as HistoryResponse;
    expect(body.rows).toEqual([]);
  });
});
