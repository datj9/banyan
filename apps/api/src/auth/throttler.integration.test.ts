/**
 * Throttler integration — verifies that `/auth/login` is rate-limited per IP.
 *
 * Per `@Throttle({ short: { limit: 5, ttl: minutes(1) } })` on AuthController.login,
 * the 6th request from the same IP within a minute must return 429. This guards
 * against credential stuffing / brute force (security audit H-2).
 *
 * Body content is intentionally invalid credentials — the throttler runs as a
 * guard *before* the controller body, so the response status pre-empts the
 * usual 401/400. The first five requests will be 400 (bad DTO) or 401 (auth
 * failure); the 6th must flip to 429.
 *
 * trust proxy: ThrottlerGuard tracks by req.ip which, with Express
 * `trust proxy: 1`, honors X-Forwarded-For. The test factory doesn't set
 * trust proxy (only main.ts does) so requests here come from 127.0.0.1 and
 * all share the same bucket. That's exactly what we want.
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
import { resetAuthFixtureCache } from '@test/auth';

describe('Throttler — /auth/login', () => {
  let container: ContainerHandle;
  let integration: IntegrationApp;

  beforeAll(async () => {
    container = await startPostgresContainer();
    integration = await bootIntegrationApp(container, { s3Stub: true, stubQueues: true });
  }, 120_000);

  afterAll(async () => {
    if (integration) await shutdownIntegrationApp(integration);
    if (container) await stopPostgresContainer(container);
    resetAuthFixtureCache();
  });

  it('returns 429 on the 6th rapid POST /auth/login from the same IP', async () => {
    const server = integration.app.getHttpServer();
    const payload = { email: 'nobody@integration.test', password: 'wrong-password' };

    // First 5: bucket has room. Status is whatever the controller returns
    // for bad creds — 401 or 400. Crucially NOT 429 and NOT 5xx.
    for (let i = 1; i <= 5; i += 1) {
      const res = await request(server).post('/auth/login').send(payload);
      expect(res.status, `request #${i} should not be throttled`).not.toBe(429);
      expect(res.status, `request #${i} should not 5xx`).toBeLessThan(500);
    }

    // 6th request in the same second must be throttled.
    const sixth = await request(server).post('/auth/login').send(payload);
    expect(sixth.status).toBe(429);
  });
});
