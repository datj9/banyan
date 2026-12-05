/**
 * Coherence test for the permissions catalog.
 *
 * Why: `CATALOG_KEYS` in `permissions.service.ts` is the source of truth for
 * which route keys exist. Two drift classes are possible and have happened:
 *   - A controller decorates with `@RequiresRoute('admin.foo')` but the key
 *     was never added to `CATALOG_KEYS`; `setRoleRoutes` silently drops it
 *     (it filters by `CATALOG_KEYS.has(key)`).
 *   - A role gains a route in `DEFAULT_ROLE_ROUTES` whose key isn't in
 *     `CATALOG_KEYS`; the bootstrap inserts it but the admin UI cannot
 *     manage it because the catalog drives the picker.
 *
 * This test catches both. Pure unit: regex-scans controller files for
 * `@RequiresRoute('key')` and reads the exported constants directly.
 */

import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { CATALOG_KEYS, DEFAULT_ROLE_ROUTES } from '@/permissions/route-catalog';

const SRC_DIR = resolve(__dirname, '..');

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

const REQUIRES_ROUTE_RE = /@RequiresRoute\(\s*['"]([^'"]+)['"]\s*\)/g;

interface ControllerKey {
  file: string;
  key: string;
}

function extractRouteKeys(): ControllerKey[] {
  const controllers = listControllerFiles(SRC_DIR);
  const keys: ControllerKey[] = [];
  for (const file of controllers) {
    const source = readFileSync(file, 'utf8');
    let match: RegExpExecArray | null;
    REQUIRES_ROUTE_RE.lastIndex = 0;
    while ((match = REQUIRES_ROUTE_RE.exec(source)) !== null) {
      const key = match[1];
      if (key !== undefined) {
        keys.push({ file: file.replace(SRC_DIR, ''), key });
      }
    }
  }
  return keys;
}

describe('permissions catalog coherence', () => {
  const controllerKeys = extractRouteKeys();

  it('found at least one @RequiresRoute decoration', () => {
    expect(controllerKeys.length).toBeGreaterThan(0);
  });

  it('every @RequiresRoute key in controllers exists in CATALOG_KEYS', () => {
    const orphaned = controllerKeys.filter(({ key }) => !CATALOG_KEYS.has(key));
    expect(orphaned).toEqual([]);
  });

  it('every key in DEFAULT_ROLE_ROUTES is a member of CATALOG_KEYS', () => {
    const orphaned: { role: string; key: string }[] = [];
    for (const [role, keys] of Object.entries(DEFAULT_ROLE_ROUTES)) {
      for (const key of keys) {
        if (!CATALOG_KEYS.has(key)) {
          orphaned.push({ role, key });
        }
      }
    }
    expect(orphaned).toEqual([]);
  });

  it('CATALOG_KEYS has no empty or whitespace entries', () => {
    const malformed = Array.from(CATALOG_KEYS).filter(
      (key) => key.length === 0 || key !== key.trim(),
    );
    expect(malformed).toEqual([]);
  });

  it('CATALOG_KEYS entries follow dotted-lowercase-or-camel-or-hyphen naming', () => {
    const pattern = /^[a-z][A-Za-z0-9-]*(\.[a-z][A-Za-z0-9-]*)*$/;
    const malformed = Array.from(CATALOG_KEYS).filter((key) => !pattern.test(key));
    expect(malformed).toEqual([]);
  });
});
