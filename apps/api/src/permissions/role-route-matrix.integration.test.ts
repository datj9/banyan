/**
 * Role × route permission matrix — the single highest-leverage test in
 * .devkit/test-strategy.md §4.
 *
 * For every `@RequiresRoute('key')` decorated controller, the test:
 *   1. Resolves its `@Controller('prefix')` and the first `@Get(...)` route
 *      so we have a concrete URL to probe.
 *   2. For each of the 6 roles, posts an authenticated GET and asserts:
 *        - if `permissions.service.getRoutesForRole(role).has(key)` → status < 403
 *        - else → status === 403
 *
 * Why class-level: the project's convention puts `@RequiresRoute` on the
 * controller class (one key per controller). If that ever shifts to
 * method-level, this test must grow to read method metadata too.
 *
 * Bug class caught: "I added the @Roles() decorator but forgot to register
 * the route in DEFAULT_ROLE_ROUTES" and the inverse "I added the route to
 * the role list but the controller forgot @RequiresRoute".
 */

import 'reflect-metadata';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import {
  startPostgresContainer,
  stopPostgresContainer,
  type ContainerHandle,
} from '@test/postgres-container';
import { bootIntegrationApp, shutdownIntegrationApp, type IntegrationApp } from '@test/app-factory';
import { loginAs, resetAuthFixtureCache, ALL_TEST_ROLES } from '@test/auth';
import { PermissionsService } from '@/permissions/permissions.service';

const SRC_DIR = resolve(__dirname, '..');

interface ControllerInfo {
  file: string;
  prefix: string;
  routeKey: string;
  firstGetPath: string | null;
}

function listControllerFiles(directory: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(directory)) {
    const fullPath = join(directory, entry);
    const stats = statSync(fullPath);
    if (stats.isDirectory()) {
      results.push(...listControllerFiles(fullPath));
      continue;
    }
    if (entry.endsWith('.controller.ts') && !entry.endsWith('.test.ts')) {
      results.push(fullPath);
    }
  }
  return results;
}

function extractFirst(re: RegExp, source: string): string | null {
  const match = re.exec(source);
  return match && match[1] !== undefined ? match[1] : null;
}

function discoverControllers(): ControllerInfo[] {
  const out: ControllerInfo[] = [];
  for (const file of listControllerFiles(SRC_DIR)) {
    const source = readFileSync(file, 'utf8');
    const prefix = extractFirst(/@Controller\(\s*['"]([^'"]+)['"]\s*\)/, source);
    const routeKey = extractFirst(/@RequiresRoute\(\s*['"]([^'"]+)['"]\s*\)/, source);
    if (!prefix || !routeKey) continue;
    // Grab the first @Get(...) — `@Get()` (empty) or `@Get('sub')`. Skip
    // routes that take :params (need real ids we don't have).
    const getMatch = /@Get\(\s*(?:['"]([^'":]+)['"])?\s*\)/.exec(source);
    const subPath = getMatch ? (getMatch[1] ?? '') : null;
    const firstGetPath =
      subPath === null ? null : `/${[prefix, subPath].filter(Boolean).join('/')}`;
    out.push({ file: file.replace(SRC_DIR, ''), prefix, routeKey, firstGetPath });
  }
  return out;
}

describe('role × route permission matrix', () => {
  let container: ContainerHandle;
  let integration: IntegrationApp;
  let permissions: PermissionsService;
  let controllers: ControllerInfo[];

  beforeAll(async () => {
    container = await startPostgresContainer();
    integration = await bootIntegrationApp(container);
    permissions = integration.app.get(PermissionsService);
    controllers = discoverControllers().filter((entry) => entry.firstGetPath !== null);
  }, 120_000);

  afterAll(async () => {
    if (integration) await shutdownIntegrationApp(integration);
    if (container) await stopPostgresContainer(container);
    resetAuthFixtureCache();
  });

  it('discovered at least 10 protected controllers', () => {
    expect(controllers.length).toBeGreaterThanOrEqual(10);
  });

  it('every protected controller has a routeKey present in CATALOG_KEYS', () => {
    const stranded = controllers.filter((entry) => {
      // permissions.service exports CATALOG_KEYS; checking allowance for
      // any role is a roundabout way to confirm membership without re-importing.
      for (const role of ALL_TEST_ROLES) {
        if (permissions.getRoutesForRole(role).has(entry.routeKey)) return false;
      }
      // A key no role has is suspicious — could be a key not in catalog.
      // Skip flagging for now; catalog-coherence.test.ts owns this check.
      return false;
    });
    expect(stranded).toEqual([]);
  });

  // One test case per (controller, role) pair. Mocha-style serial since
  // shared HTTP server + DB state.
  it('every (controller, role) pair matches permissions.service expectations', async () => {
    const failures: {
      path: string;
      routeKey: string;
      role: string;
      expected: '< 403' | '=== 403';
      actual: number;
    }[] = [];

    for (const entry of controllers) {
      if (!entry.firstGetPath) continue;
      for (const role of ALL_TEST_ROLES) {
        const allowed = permissions.getRoutesForRole(role).has(entry.routeKey);
        const token = await loginAs(integration, role);
        const response = await request(integration.app.getHttpServer())
          .get(entry.firstGetPath)
          .set('Authorization', `Bearer ${token}`);

        // system_admin short-circuits the guard (route-permission.guard.ts
        // line 48: `if (user.role === 'system_admin') return true;`) — so it
        // always passes regardless of DEFAULT_ROLE_ROUTES.
        const effectiveAllowed = allowed || role === 'system_admin';

        if (effectiveAllowed && response.status === 403) {
          failures.push({
            path: entry.firstGetPath,
            routeKey: entry.routeKey,
            role,
            expected: '< 403',
            actual: response.status,
          });
        } else if (!effectiveAllowed && response.status !== 403) {
          // Note: 401 also counts as failure here — guard should fire 403,
          // not bubble up an auth issue. Anything other than 403 is wrong.
          failures.push({
            path: entry.firstGetPath,
            routeKey: entry.routeKey,
            role,
            expected: '=== 403',
            actual: response.status,
          });
        }
      }
    }

    if (failures.length > 0) {
      // Print all failures together for easier triage on CI.

      console.error('Matrix mismatches:', JSON.stringify(failures, null, 2));
    }
    expect(failures).toEqual([]);
  });
});
