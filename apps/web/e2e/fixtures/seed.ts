/**
 * E2E fixture seeder.
 *
 * Creates one user per supported role via the /api/auth/invite endpoint.
 * Idempotent — skips users that already exist (login check returns 200).
 *
 * Called from auth.setup.ts before per-role login.
 *
 * Limitations:
 * - `finance` role is not in the invite DTO's allowed role list.
 *   Finance fixture users must be seeded at the DB level separately.
 * - Manager–employee hierarchy (managerId FK) is not established here.
 *   Leave-workflow specs that need an approval chain must set it up
 *   in their own beforeAll hook via the API.
 */

import { API_BASE_URL, ADMIN_CREDENTIALS, FIXTURE_USERS, type E2ERole } from './credentials';

interface LoginResponse {
  accessToken: string;
}

async function loginApi(email: string, password: string): Promise<string> {
  const response = await fetch(`${API_BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) {
    throw new Error(`Seed: admin login failed (${response.status}) for ${email}`);
  }
  const data = (await response.json()) as LoginResponse;
  return data.accessToken;
}

async function userExists(email: string, password: string): Promise<boolean> {
  const response = await fetch(`${API_BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  return response.ok;
}

/**
 * Ensures all fixture users exist in the database.
 * Safe to call multiple times — will not recreate existing users.
 */
export async function ensureFixtureUsers(): Promise<void> {
  let adminToken: string;
  try {
    adminToken = await loginApi(ADMIN_CREDENTIALS.email, ADMIN_CREDENTIALS.password);
  } catch (error) {
    console.warn('[e2e seed] Could not log in as admin — skipping fixture creation:', error);
    return;
  }

  const roleEntries = Object.entries(FIXTURE_USERS) as [E2ERole, (typeof FIXTURE_USERS)[E2ERole]][];

  for (const [role, creds] of roleEntries) {
    const exists = await userExists(creds.email, creds.password);
    if (exists) {
      continue;
    }

    const inviteBody = {
      email: creds.email,
      password: creds.password,
      role,
      fullName: creds.fullName,
      jobGrade: 'associate', // baseline grade seeded by migration 0008
      employmentStatus: 'permanent',
      probationDays: 0, // no probation for E2E fixture users
    };

    const response = await fetch(`${API_BASE_URL}/api/auth/invite`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify(inviteBody),
    });

    if (response.ok || response.status === 409) {
      continue; // created or already exists (race condition)
    }

    const body = await response.text();
    console.warn(`[e2e seed] Could not create ${role} fixture user (${response.status}): ${body}`);
  }
}
