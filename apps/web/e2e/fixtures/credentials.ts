/**
 * E2E fixture user credentials.
 *
 * Credentials are read from environment variables first (for CI override),
 * then fall back to deterministic local-dev defaults.
 *
 * finance role cannot be created via the /api/auth/invite endpoint
 * (the DTO restricts roles to employee/manager/hr/director/system_admin).
 * Finance fixtures require a direct DB insert or a future invite-DTO update.
 */

export const API_BASE_URL = process.env.E2E_API_URL ?? 'http://localhost:3000';

export const ADMIN_CREDENTIALS = {
  email: process.env.E2E_ADMIN_EMAIL ?? 'admin@example.com',
  password: process.env.E2E_ADMIN_PASSWORD ?? 'changeme12345',
};

export type E2ERole = 'employee' | 'manager' | 'hr' | 'director' | 'system_admin';

export interface FixtureUser {
  email: string;
  password: string;
  fullName: string;
}

export const FIXTURE_USERS: Record<E2ERole, FixtureUser> = {
  employee: {
    email: process.env.E2E_EMPLOYEE_EMAIL ?? 'employee@example.com',
    password: process.env.E2E_EMPLOYEE_PASSWORD ?? 'test-password',
    fullName: 'E2E Employee',
  },
  manager: {
    email: process.env.E2E_MANAGER_EMAIL ?? 'manager@example.com',
    password: process.env.E2E_MANAGER_PASSWORD ?? 'test-password',
    fullName: 'E2E Manager',
  },
  hr: {
    email: process.env.E2E_HR_EMAIL ?? 'hr@example.com',
    password: process.env.E2E_HR_PASSWORD ?? 'test-password',
    fullName: 'E2E HR',
  },
  director: {
    email: process.env.E2E_DIRECTOR_EMAIL ?? 'director@example.com',
    password: process.env.E2E_DIRECTOR_PASSWORD ?? 'test-password',
    fullName: 'E2E Director',
  },
  system_admin: {
    email: process.env.E2E_SYSADMIN_EMAIL ?? 'sysadmin@example.com',
    password: process.env.E2E_SYSADMIN_PASSWORD ?? 'test-password',
    fullName: 'E2E SysAdmin',
  },
};
