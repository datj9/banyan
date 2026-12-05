/**
 * Smoke test for the integration rig itself.
 *
 * If this passes, the scaffold is solid:
 *   - Postgres testcontainer starts and migrations apply
 *   - Nest AppModule boots against the container
 *   - The health endpoint responds 200
 *   - `loginAs(role)` produces a token the JwtAuthGuard accepts (returns
 *     non-401 on a JWT-protected endpoint)
 *
 * Per-feature integration tests should NOT duplicate this scaffold-validation
 * — they should assume the rig works and focus on their own assertions.
 */

import 'reflect-metadata';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import {
  startPostgresContainer,
  stopPostgresContainer,
  type ContainerHandle,
} from './postgres-container';
import { bootIntegrationApp, shutdownIntegrationApp, type IntegrationApp } from './app-factory';
import { loginAs, resetAuthFixtureCache, ALL_TEST_ROLES } from './auth';

describe('integration rig — smoke', () => {
  let container: ContainerHandle;
  let integration: IntegrationApp;

  beforeAll(async () => {
    container = await startPostgresContainer();
    integration = await bootIntegrationApp(container);
  });

  afterAll(async () => {
    if (integration) await shutdownIntegrationApp(integration);
    if (container) await stopPostgresContainer(container);
    resetAuthFixtureCache();
  });

  it('health endpoint returns 200', async () => {
    const response = await request(integration.app.getHttpServer()).get('/health');
    expect(response.status).toBe(200);
    expect(response.body.status).toBe('ok');
  });

  it('loginAs creates a fixture user for every role and signs a usable token', async () => {
    for (const role of ALL_TEST_ROLES) {
      const token = await loginAs(integration, role);
      expect(token).toMatch(/^eyJ/); // JWT header always starts with eyJ (base64 of {"alg")
      expect(token.split('.')).toHaveLength(3);
    }
  });

  it('a token issued for `employee` is accepted by an authenticated endpoint', async () => {
    const token = await loginAs(integration, 'employee');
    const response = await request(integration.app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${token}`);
    // /auth/me may return 200 or 404 (no employee row yet) but must NOT be
    // 401 — that would mean the JWT was rejected by the guard.
    expect(response.status).not.toBe(401);
  });

  it('the same endpoint returns 401 without a token', async () => {
    const response = await request(integration.app.getHttpServer()).get('/auth/me');
    expect(response.status).toBe(401);
  });
});
