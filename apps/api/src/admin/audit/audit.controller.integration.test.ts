/**
 * Integration tests for `GET /admin/audit/salary`, `GET /admin/audit/leave`, and `GET /admin/audit/outbound`.
 *
 * The role-route-matrix integration test already probes the first GET of every
 * @RequiresRoute controller — for AuditController that's `/admin/audit/salary`.
 * This file adds:
 *   - explicit coverage for the second and third endpoints `/admin/audit/leave` and `/admin/audit/outbound`
 *   - 401 (missing token) behaviour, which the matrix doesn't assert
 *   - response-shape assertion so the controller can't silently change contract
 *
 * Auth contract: `@Roles('hr','system_admin')` + `@RequiresRoute('admin.audit.*')`.
 * Allowed roles: hr, system_admin. Denied: employee, manager, director, finance.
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

interface AuditListResponse {
  rows: unknown[];
}

interface OutboundAuditListResponse {
  rows: Array<{
    id: string;
    provider: string;
    operation: string;
    actorUserId: string | null;
    actorName: string | null;
    actorEmail: string | null;
    modelId: string | null;
    status: 'success' | 'error';
    latencyMs: number;
    inputTokens: number | null;
    outputTokens: number | null;
    costCents: number | null;
    httpStatus: number | null;
    errorMessage: string | null;
    metadata: Record<string, unknown> | null;
    createdAt: string;
  }>;
  summary: {
    total: number;
    success: number;
    error: number;
    totalCostCents: number;
    avgLatencyMs: number | null;
  };
}

const ALLOWED: readonly AppRole[] = ['hr', 'system_admin'];
const DENIED: readonly AppRole[] = ['employee', 'manager', 'director', 'finance'];

describe('GET /admin/audit/{salary,leave,outbound} — integration', () => {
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

  // ── Auth: missing token ────────────────────────────────────────────────────

  it('returns 401 when no Authorization header is sent (salary)', async () => {
    const response = await request(integration.app.getHttpServer()).get('/admin/audit/salary');
    expect(response.status).toBe(401);
  });

  it('returns 401 when no Authorization header is sent (leave)', async () => {
    const response = await request(integration.app.getHttpServer()).get('/admin/audit/leave');
    expect(response.status).toBe(401);
  });

  it('returns 401 when no Authorization header is sent (outbound)', async () => {
    const response = await request(integration.app.getHttpServer()).get('/admin/audit/outbound');
    expect(response.status).toBe(401);
  });

  // ── Role matrix: salary ─────────────────────────────────────────────────────

  it.each(ALLOWED)('allows %s to GET /admin/audit/salary', async (role) => {
    const token = await loginAs(integration, role);
    const response = await request(integration.app.getHttpServer())
      .get('/admin/audit/salary')
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(200);
    const body = response.body as AuditListResponse;
    expect(Array.isArray(body.rows)).toBe(true);
  });

  it.each(DENIED)('denies %s GET /admin/audit/salary with 403', async (role) => {
    const token = await loginAs(integration, role);
    const response = await request(integration.app.getHttpServer())
      .get('/admin/audit/salary')
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(403);
  });

  // ── Role matrix: leave ──────────────────────────────────────────────────────

  it.each(ALLOWED)('allows %s to GET /admin/audit/leave', async (role) => {
    const token = await loginAs(integration, role);
    const response = await request(integration.app.getHttpServer())
      .get('/admin/audit/leave')
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(200);
    const body = response.body as AuditListResponse;
    expect(Array.isArray(body.rows)).toBe(true);
  });

  it.each(DENIED)('denies %s GET /admin/audit/leave with 403', async (role) => {
    const token = await loginAs(integration, role);
    const response = await request(integration.app.getHttpServer())
      .get('/admin/audit/leave')
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(403);
  });

  // ── Role matrix: outbound ───────────────────────────────────────────────────

  it.each(ALLOWED)('allows %s to GET /admin/audit/outbound', async (role) => {
    const token = await loginAs(integration, role);
    const response = await request(integration.app.getHttpServer())
      .get('/admin/audit/outbound')
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(200);
    const body = response.body as OutboundAuditListResponse;
    expect(Array.isArray(body.rows)).toBe(true);
    expect(body.summary).toBeDefined();
    expect(body.summary.total).toBe(0);
    expect(body.summary.success).toBe(0);
    expect(body.summary.error).toBe(0);
    expect(body.summary.totalCostCents).toBe(0);
    expect(body.summary.avgLatencyMs).toBeNull();
  });

  it.each(DENIED)('denies %s GET /admin/audit/outbound with 403', async (role) => {
    const token = await loginAs(integration, role);
    const response = await request(integration.app.getHttpServer())
      .get('/admin/audit/outbound')
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(403);
  });

  // ── Query params accepted (does not crash the SQL builder) ────────────────

  it('accepts known action filter for salary without 500', async () => {
    const token = await loginAs(integration, 'hr');
    const response = await request(integration.app.getHttpServer())
      .get('/admin/audit/salary?action=bulk_export&limit=10')
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(200);
  });

  it('silently ignores unknown action filter for salary', async () => {
    const token = await loginAs(integration, 'hr');
    const response = await request(integration.app.getHttpServer())
      .get('/admin/audit/salary?action=not-a-real-action')
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(200);
  });

  it('accepts query params for outbound without 500', async () => {
    const token = await loginAs(integration, 'hr');
    const response = await request(integration.app.getHttpServer())
      .get('/admin/audit/outbound?provider=gemini&status=success&limit=50')
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(200);
  });
});
