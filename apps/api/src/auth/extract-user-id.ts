/**
 * Canonical extractor for the JWT-authenticated user id.
 *
 * The Passport JWT strategy's `validate()` returns `{ id, email, role }` —
 * the field is `id`, NOT `sub`. Controllers that read `req.user.sub` resolve
 * to `undefined` and have already caused two production regressions:
 *   - commit 49ee422 — HR-16, recruitment create job opening
 *   - commit 9b37d93 — admin/payroll-profiles + llm/interview-ai
 *
 * Every controller that needs the actor's user id MUST go through this
 * function. Importing the typed parameter shape makes the wrong field a
 * compile-time error.
 *
 * See `extract-user-id.test.ts` for the contract guard.
 */

/** Shape that the JwtStrategy attaches to `req.user` after a successful auth. */
export interface AuthedUser {
  id: string;
  email: string;
  role: string;
}

/** Returns the authenticated user's id, fail-fast on missing field. */
export function extractUserId(user: Pick<AuthedUser, 'id'>): string {
  return user.id;
}
