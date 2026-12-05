/**
 * Auth state file helpers shared between auth.setup.ts and spec files.
 * Kept in fixtures/ so specs can import without triggering Playwright's
 * "test file should not import test file" restriction.
 */

import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { E2ERole } from './credentials';

const thisDir = path.dirname(fileURLToPath(import.meta.url));

/** Absolute path to the per-role storageState directory. */
export const AUTH_DIR = path.join(thisDir, '..', '.auth');

/** Returns the absolute path to the storageState file for a given role. */
export function authFile(role: E2ERole): string {
  return path.join(AUTH_DIR, `${role}.json`);
}
