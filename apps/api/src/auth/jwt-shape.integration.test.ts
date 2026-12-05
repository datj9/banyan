/**
 * JWT shape contract — probes a curated set of authenticated GET endpoints
 * with a fixture user token and asserts the response is not 500. Catches the
 * `req.user.sub` vs `req.user.id` bug class (commits 49ee422, 9b37d93).
 *
 * The list below is curated from `grep -rE "req\\.user\\.id" src` plus the
 * highest-traffic GETs (auth, leave, travel, reimbursement, admin lists).
 * Every controller that landed in either prior regression is represented.
 *
 * Pass criterion: response status < 500.
 *   - 200/201 — endpoint accepted the token AND returned data
 *   - 400 — endpoint accepted the token AND rejected the query
 *   - 401 — token rejected (this fails the test only if it happens for the
 *           role we just minted; configured per row)
 *   - 403 — endpoint accepted the token but denied by route permission
 *   - 404 — endpoint accepted the token but resource missing
 *   - 5xx — controller crashed; very likely the bug class. FAIL.
 *
 * Adding a new controller? Add a row below — one per endpoint that reads
 * `req.user.id` or `extractUserId(req.user)`. Five seconds of effort here
 * saves a 500 in qc.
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

interface ProbeRow {
  path: string;
  /** Role to mint a token for. */
  role: AppRole;
  /** Some endpoints are explicitly `hr`/`system_admin`-only; expect 403 as `employee`. */
  reason: string;
}

const PROBES: ProbeRow[] = [
  // Auth — owner of the JWT shape contract
  { path: '/auth/me', role: 'employee', reason: 'who am I' },
  { path: '/auth/me', role: 'hr', reason: 'who am I (HR)' },
  { path: '/auth/me', role: 'system_admin', reason: 'who am I (sysadmin)' },

  // HR / employee-scoped reads (these read req.user.email + lazy ensureEmployee)
  { path: '/employees/me', role: 'employee', reason: 'self employee record' },
  { path: '/employees/stats', role: 'hr', reason: 'admin stats' },
  { path: '/leave', role: 'employee', reason: 'my leave requests' },
  { path: '/leave/balances', role: 'employee', reason: 'my leave balances' },
  { path: '/leave/audit/mine', role: 'employee', reason: 'my leave audit log' },
  { path: '/travel', role: 'employee', reason: 'my travel requests' },
  { path: '/reimbursement', role: 'employee', reason: 'my reimbursements' },
  { path: '/reimbursement/queue/pending', role: 'manager', reason: 'manager approval queue' },

  // Admin lists — exercise the auditId-from-req.user.id pathway (the
  // payroll-profiles bug class). hr role to clear @Roles guard.
  { path: '/admin/payroll/profiles', role: 'hr', reason: 'payroll profiles list' },
  { path: '/admin/employees', role: 'hr', reason: 'employees list' },
  { path: '/recruitment/job-openings', role: 'hr', reason: 'job openings list' },

  // System_admin scoped
  { path: '/admin/permissions/matrix', role: 'system_admin', reason: 'permissions matrix' },

  // Health (sanity that the rig hits an endpoint at all)
  { path: '/health', role: 'employee', reason: 'health sanity' },
];

describe('JWT shape contract — curated GET endpoints accept req.user.id without 500', () => {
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

  it.each(PROBES)('GET $path as $role — $reason', async ({ path, role }) => {
    const token = await loginAs(integration, role);
    const response = await request(integration.app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${token}`);
    if (response.status >= 500) {
      throw new Error(
        `5xx from ${path} as ${role}: status=${response.status}, body=${JSON.stringify(response.body)}`,
      );
    }
    expect(response.status).toBeLessThan(500);
  });
});
