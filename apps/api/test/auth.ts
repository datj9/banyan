/**
 * Per-role authenticated test users for integration tests.
 *
 * `loginAs(integration, role)` ensures a `users` row exists for the role and
 * returns a signed access token whose payload matches what the production
 * AuthService emits at login: `{ sub: user.id, email, role }`.
 *
 * The token can be used directly with supertest:
 *
 *   const token = await loginAs(integration, 'hr');
 *   await request(integration.app.getHttpServer())
 *     .get('/admin/employees')
 *     .set('Authorization', `Bearer ${token}`)
 *     .expect(200);
 *
 * Helper does not create employee rows — most controllers lazy-resolve via
 * `ensureEmployee(db, email)` from the email claim. If an integration test
 * needs a pre-seeded employee, seed it explicitly.
 */

import { JwtService } from '@nestjs/jwt';
import { eq } from 'drizzle-orm';
import * as argon2 from 'argon2';
import { DB, type Db } from '@/db/db.module';
import { users, employees } from '@/db/schema';
import type { AppRole } from '@/auth/auth.service';
import type { IntegrationApp } from './app-factory';

const ROLES_WITH_FIXTURE = [
  'employee',
  'manager',
  'hr',
  'director',
  'system_admin',
  'finance',
  'interviewer',
] as const satisfies readonly AppRole[];

export const ALL_TEST_ROLES = ROLES_WITH_FIXTURE;

interface FixtureUser {
  id: string;
  email: string;
  role: AppRole;
}

const FIXTURE_CACHE = new Map<string, FixtureUser>();

function fixtureEmail(role: AppRole): string {
  return `${role}@integration.test`;
}

async function ensureFixtureEmployee(db: Db, email: string, role: AppRole): Promise<string> {
  const [existing] = await db.select().from(employees).where(eq(employees.email, email)).limit(1);
  if (existing) return existing.id;

  // job_grade `associate` is seeded by migration 0008. country defaults to ID.
  const employeeCode = `TEST-${role.toUpperCase()}`.slice(0, 20);
  const [created] = await db
    .insert(employees)
    .values({
      employeeCode,
      fullName: `Test ${role}`,
      email,
      jobGrade: 'associate',
      employmentStatus: 'permanent',
      joinDate: new Date('2024-01-01T00:00:00Z'),
      countryCode: 'ID',
      salaryCurrency: 'IDR',
    })
    .returning({ id: employees.id });
  if (!created) throw new Error(`Failed to insert fixture employee for ${role}`);
  return created.id;
}

async function ensureFixtureUser(db: Db, role: AppRole): Promise<FixtureUser> {
  const cacheKey = `${role}`;
  const cached = FIXTURE_CACHE.get(cacheKey);
  if (cached) return cached;

  const email = fixtureEmail(role);
  const [existing] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (existing) {
    const fixture: FixtureUser = { id: existing.id, email: existing.email, role: existing.role };
    FIXTURE_CACHE.set(cacheKey, fixture);
    return fixture;
  }

  // Seed an employee row first so controllers that read req.user.email →
  // employees.email don't hit ensureEmployee's lazy-create path (which can
  // fail with FK constraints on a fresh DB). Linking via users.employee_id
  // mirrors the auth-invite linkage fix (commit 77872f4).
  const employeeId = await ensureFixtureEmployee(db, email, role);

  const passwordHash = await argon2.hash('integration-test-password', { type: argon2.argon2id });
  const [created] = await db
    .insert(users)
    .values({ email, passwordHash, role, employeeId })
    .returning({ id: users.id, email: users.email, role: users.role });
  if (!created) throw new Error(`Failed to insert fixture user for ${role}`);

  const fixture: FixtureUser = { id: created.id, email: created.email, role: created.role };
  FIXTURE_CACHE.set(cacheKey, fixture);
  return fixture;
}

export async function loginAs(integration: IntegrationApp, role: AppRole): Promise<string> {
  const db = integration.app.get<Db>(DB);
  const fixture = await ensureFixtureUser(db, role);
  const jwt = integration.app.get(JwtService);
  return jwt.signAsync(
    { sub: fixture.id, email: fixture.email, role: fixture.role },
    { secret: integration.jwtSecret, expiresIn: '1h' },
  );
}

export async function fixtureUser(integration: IntegrationApp, role: AppRole): Promise<FixtureUser> {
  const db = integration.app.get<Db>(DB);
  return ensureFixtureUser(db, role);
}

/** Clear the per-process fixture cache between containers (used in afterAll). */
export function resetAuthFixtureCache(): void {
  FIXTURE_CACHE.clear();
}
