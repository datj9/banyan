/**
 * Helpers for inspecting pg driver errors that have been wrapped by drizzle.
 *
 * Drizzle wraps the original pg `DatabaseError` in its own `DrizzleQueryError`
 * (which has its own `code: 'DRIZZLE_QUERY_ERROR'` string). A naive top-level
 * read of `err.code` therefore returns the wrapper code, not the underlying
 * Postgres SQLSTATE — and `instanceof DatabaseError` is unreliable across
 * driver versions. These helpers walk the `.cause` chain up to four levels
 * deep looking for the named field on a pg error shape.
 *
 * Centralized here so every controller that catches DB errors uses the same
 * lookup. A bare `err.code === '23505'` check inside a controller is a known
 * regression class — see the Week-3 backfill of `claim-categories.controller`
 * which hit this exact gap.
 */

const SQLSTATE_RE = /^[0-9A-Z]{5}$/;

function readPgField(err: unknown, fieldName: string): string | undefined {
  let current: unknown = err;
  for (let depth = 0; depth < 4; depth += 1) {
    if (typeof current !== 'object' || current === null) return undefined;
    if (fieldName in current) {
      const value = (current as Record<string, unknown>)[fieldName];
      if (typeof value === 'string' && SQLSTATE_RE.test(value) && fieldName === 'code') {
        return value;
      }
      if (typeof value === 'string' && fieldName !== 'code') {
        return value;
      }
    }
    if ('cause' in current) {
      current = (current as { cause: unknown }).cause;
      continue;
    }
    return undefined;
  }
  return undefined;
}

export function pgErrorCode(err: unknown): string | undefined {
  return readPgField(err, 'code');
}

export function pgConstraintName(err: unknown): string | undefined {
  return readPgField(err, 'constraint');
}

export function isUniqueViolation(err: unknown): boolean {
  return pgErrorCode(err) === '23505';
}

export function isForeignKeyViolation(err: unknown): boolean {
  return pgErrorCode(err) === '23503';
}
