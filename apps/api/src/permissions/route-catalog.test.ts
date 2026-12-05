/**
 * Cross-validation tests between the API route catalog and the shared
 * packages/shared/src/routes.ts source of truth.
 *
 * Tests verify:
 *   1. Every key in CATALOG_KEYS appears in ROUTE_CATALOG from shared.
 *   2. Every key in ROUTE_CATALOG appears in CATALOG_KEYS (bidirectional sync).
 *   3. For each role, every route in DEFAULT_ROLE_ROUTES[role] is in CATALOG_KEYS.
 */

import { describe, it, expect } from 'vitest';
import {
  ROUTE_CATALOG,
  DEFAULT_ROLE_ROUTES as SHARED_DEFAULT_ROLE_ROUTES,
} from '../../../../packages/shared/src/routes';
import { ROLES, CATALOG_KEYS, DEFAULT_ROLE_ROUTES } from '@/permissions/route-catalog';

const sharedKeySet = new Set(ROUTE_CATALOG.map((e) => e.key));

describe('route-catalog cross-validation', () => {
  it('every key in CATALOG_KEYS appears in ROUTE_CATALOG', () => {
    const missing = Array.from(CATALOG_KEYS).filter((k) => !sharedKeySet.has(k));
    expect(missing).toEqual([]);
  });

  it('every key in ROUTE_CATALOG appears in CATALOG_KEYS', () => {
    const missing = Array.from(sharedKeySet).filter((k) => !CATALOG_KEYS.has(k));
    expect(missing).toEqual([]);
  });

  it('every DEFAULT_ROLE_ROUTES entry is inside CATALOG_KEYS', () => {
    const orphaned: { role: string; key: string }[] = [];
    for (const role of ROLES) {
      for (const key of DEFAULT_ROLE_ROUTES[role]) {
        if (!CATALOG_KEYS.has(key)) {
          orphaned.push({ role, key });
        }
      }
    }
    expect(orphaned).toEqual([]);
  });

  it('keeps API and shared default role routes in sync', () => {
    for (const role of ROLES) {
      expect(DEFAULT_ROLE_ROUTES[role]).toEqual(SHARED_DEFAULT_ROLE_ROUTES[role]);
    }
  });
});
