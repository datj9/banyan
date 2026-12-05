/**
 * Integration-level tests for POST /admin/employees/import/validate.
 *
 * Uses a minimal Nest testing module that registers only the
 * EmployeesImportController and its direct dependencies — no full AdminModule
 * import so the WorkflowModule / CronModule DI graph is not pulled in.
 * All I/O (DB, EmployeesImportService) is stubbed.
 *
 * Phase 2 + Phase 9 coverage.
 */

import 'reflect-metadata';
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { Module, ValidationPipe } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { JwtModule } from '@nestjs/jwt';
import { JwtService } from '@nestjs/jwt';
import {
  EmployeesImportService,
  type ValidationCaches,
  type ValidateRowInput,
  type ValidateRowResult,
} from '@/admin/employees-import.service';
import { DB } from '@/db/db.module';
import { JwtStrategy } from '@/auth/jwt.strategy';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { PermissionsService } from '@/permissions/permissions.service';
import { AuthService } from '@/auth/auth.service';
import { EmployeesImportController } from '@/admin/employees-import.controller';

const TEST_JWT_SECRET = 'test-secret-for-import-validate';

// ─── Stub caches returned by loadValidationCaches ─────────────────────────────

const STUB_CACHES: ValidationCaches = {
  costCenterCache: new Map([['engineering', 'cc-1']]),
  jobGradeCache: new Set(['manager', 'associate', 'executive']),
  countryCache: new Set(['ID', 'VN', 'SG']),
  costCenterNames: ['Engineering'],
  salaryCurrencies: ['IDR', 'VND', 'SGD'],
};

// ─── Stub EmployeesImportService ──────────────────────────────────────────────

const mockValidateRow = vi
  .fn()
  .mockImplementation(
    async (row: ValidateRowInput, caches: ValidationCaches): Promise<ValidateRowResult> => {
      const cellErrors: Partial<Record<string, string>> = {};
      const normalized = {};
      if (row.jobGrade && !caches.jobGradeCache.has(row.jobGrade)) {
        cellErrors['jobGrade'] = `unknown jobGrade "${row.jobGrade}"`;
      }
      return { cellErrors, normalized };
    },
  );

const stubImporter: Partial<EmployeesImportService> = {
  loadValidationCaches: vi.fn().mockResolvedValue(STUB_CACHES),
  validateRow: mockValidateRow,
  parseSpreadsheet: vi.fn(),
  mapColumns: vi.fn(),
};

// Stub DB. Two query shapes share this stub and must resolve differently:
//   1. JwtStrategy auth lookup (added in #147): select→from→leftJoin→where→limit
//      — must return an active user row, otherwise every request 401s.
//   2. Controller email lookups: select→from→where — return [] (no existing
//      emails). Tests override this per-call via `stubDb.where.mockResolvedValueOnce`.
// The `.leftJoin()` call marks the auth query, so its terminal `.where()`
// returns a chainable object whose `.limit()` resolves to the active user.
const AUTH_USER_ROW = { id: 'test-user-id', employeeActive: true };

const stubDb = {
  // Email-lookup terminal step (no leftJoin). Overridable per-test.
  where: vi.fn().mockResolvedValue([]),
  select: vi.fn().mockImplementation(() => {
    let isAuthLookup = false;
    const builder = {
      from: () => builder,
      leftJoin: () => {
        isAuthLookup = true;
        return builder;
      },
      where: (...args: unknown[]) =>
        isAuthLookup ? { limit: () => Promise.resolve([AUTH_USER_ROW]) } : stubDb.where(...args),
    };
    return builder;
  }),
};

// Stub PermissionsService — allows all routes for hr/system_admin users in tests
// getRoutesForRole returns a Set that contains every possible route key.
const stubPermissions = {
  getRoutesForRole: vi.fn().mockReturnValue(new Set<string>(['admin.employees.import'])),
  onModuleInit: vi.fn().mockResolvedValue(undefined),
};

// ─── Minimal test module ──────────────────────────────────────────────────────
// We register only the controller + its direct provider deps. This avoids
// pulling in WorkflowModule/CronModule/etc. which would all need their own DB.

@Module({
  imports: [
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.register({ secret: TEST_JWT_SECRET }),
  ],
  controllers: [EmployeesImportController],
  providers: [
    JwtStrategy,
    JwtAuthGuard,
    RolesGuard,
    RoutePermissionGuard,
    {
      provide: DB,
      useValue: stubDb,
    },
    {
      provide: EmployeesImportService,
      useValue: stubImporter,
    },
    {
      provide: AuthService,
      useValue: { invite: vi.fn() },
    },
    {
      provide: PermissionsService,
      useValue: stubPermissions,
    },
  ],
})
class TestImportModule {}

// ─── Token factory ────────────────────────────────────────────────────────────

function makeToken(role: string): string {
  const jwt = new JwtService({ secret: TEST_JWT_SECRET });
  return jwt.sign({ sub: 'test-user-id', email: `${role}@test.com`, role }, { expiresIn: '1h' });
}

// ─── App bootstrap ────────────────────────────────────────────────────────────

let app: INestApplication;

beforeAll(async () => {
  process.env.JWT_ACCESS_SECRET = TEST_JWT_SECRET;
  process.env.DATABASE_URL = 'postgresql://stub:stub@localhost:5432/stub';
  process.env.NODE_ENV = 'test';

  const moduleRef = await Test.createTestingModule({
    imports: [TestImportModule],
  }).compile();

  app = moduleRef.createNestApplication({ logger: false });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await app.init();
}, 30_000);

afterAll(async () => {
  if (app) await app.close();
});

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('POST /admin/employees/import/validate', () => {
  it('returns 400 when rows is empty', async () => {
    const token = makeToken('hr');
    const res = await request(app.getHttpServer())
      .post('/admin/employees/import/validate')
      .set('Authorization', `Bearer ${token}`)
      .send({ rows: [] });
    expect(res.status).toBe(400);
  });

  it('returns 401 without bearer token', async () => {
    const res = await request(app.getHttpServer())
      .post('/admin/employees/import/validate')
      .send({ rows: [{ email: 'x@y.z' }] });
    expect(res.status).toBe(401);
  });

  it('returns 403 for employee role (not hr/system_admin)', async () => {
    const token = makeToken('employee');
    const res = await request(app.getHttpServer())
      .post('/admin/employees/import/validate')
      .set('Authorization', `Bearer ${token}`)
      .send({ rows: [{ email: 'x@y.z' }] });
    expect(res.status).toBe(403);
  });

  it('returns 2xx with results and allowedValues for hr role with one valid row', async () => {
    const token = makeToken('hr');
    const res = await request(app.getHttpServer())
      .post('/admin/employees/import/validate')
      .set('Authorization', `Bearer ${token}`)
      .send({ rows: [{ email: 'alice@example.com', jobGrade: 'manager' }] });

    // NestJS @Post defaults to 201; accept both 200 and 201
    expect([200, 201]).toContain(res.status);
    expect(Array.isArray(res.body.results)).toBe(true);
    expect(res.body.results).toHaveLength(1);
    expect(res.body.results[0].cellErrors).toEqual({});
    expect(res.body.allowedValues.jobGrades.length).toBeGreaterThan(0);
    expect(res.body.allowedValues.countries.length).toBeGreaterThan(0);
    expect(res.body.allowedValues.employmentStatuses).toContain('permanent');
  });

  it('returns 2xx with cellErrors.jobGrade for bad-jobGrade row', async () => {
    const token = makeToken('hr');
    const res = await request(app.getHttpServer())
      .post('/admin/employees/import/validate')
      .set('Authorization', `Bearer ${token}`)
      .send({ rows: [{ email: 'bob@example.com', jobGrade: 'nonexistent_grade' }] });

    expect([200, 201]).toContain(res.status);
    expect(res.body.results[0].cellErrors.jobGrade).toMatch(/unknown jobGrade/);
  });

  // AC9 server-side: 1001 rows → 400 (ArrayMaxSize enforcement)
  it('returns 400 for 1001 rows (ArrayMaxSize — AC9)', async () => {
    const token = makeToken('hr');
    const rows = Array.from({ length: 1001 }, (_, i) => ({ email: `r${i}@x.z` }));
    const res = await request(app.getHttpServer())
      .post('/admin/employees/import/validate')
      .set('Authorization', `Bearer ${token}`)
      .send({ rows });
    expect(res.status).toBe(400);
  });

  // AC9: exactly 1000 rows is accepted (boundary value)
  it('returns 2xx for exactly 1000 rows (boundary — AC9)', async () => {
    const token = makeToken('hr');
    const rows = Array.from({ length: 1000 }, (_, i) => ({ email: `r${i}@x.z` }));
    const res = await request(app.getHttpServer())
      .post('/admin/employees/import/validate')
      .set('Authorization', `Bearer ${token}`)
      .send({ rows });
    expect([200, 201]).toContain(res.status);
    expect(res.body.results).toHaveLength(1000);
  });

  it('returns only requested indices when rowIndices is provided', async () => {
    const token = makeToken('hr');
    const res = await request(app.getHttpServer())
      .post('/admin/employees/import/validate')
      .set('Authorization', `Bearer ${token}`)
      .send({
        rows: [{ email: 'r0@x.z' }, { email: 'r1@x.z' }, { email: 'r2@x.z' }, { email: 'r3@x.z' }],
        rowIndices: [0, 2],
      });

    expect([200, 201]).toContain(res.status);
    expect(res.body.results).toHaveLength(2);
    expect(res.body.results[0].index).toBe(0);
    expect(res.body.results[1].index).toBe(2);
  });

  // AC7 server-side: duplicate email → warnings.email, not cellErrors.email
  it('sets warnings.email (not cellErrors) when row email matches existing employee (AC7)', async () => {
    const token = makeToken('hr');
    const existingEmail = 'existing@example.com';

    // Override the db stub for this test to return a matching employee email
    (stubDb.where as ReturnType<typeof vi.fn>).mockResolvedValueOnce([{ email: existingEmail }]);

    const res = await request(app.getHttpServer())
      .post('/admin/employees/import/validate')
      .set('Authorization', `Bearer ${token}`)
      .send({ rows: [{ email: existingEmail }] });

    expect([200, 201]).toContain(res.status);
    expect(res.body.results[0].cellErrors.email).toBeUndefined();
    expect(res.body.results[0].warnings.email).toMatch(/already exists/);
  });

  // system_admin role should also be allowed (guard smoke test)
  it('returns 2xx for system_admin role', async () => {
    const token = makeToken('system_admin');
    const res = await request(app.getHttpServer())
      .post('/admin/employees/import/validate')
      .set('Authorization', `Bearer ${token}`)
      .send({ rows: [{ email: 'admin@example.com' }] });
    expect([200, 201]).toContain(res.status);
  });

  // Edge case: non-ISO date string — cellErrors.joinDate set (validate endpoint delegates to service)
  it('includes cellErrors for a row with an invalid date (edge case from grill)', async () => {
    // Override mockValidateRow to return a joinDate error for this test
    mockValidateRow.mockResolvedValueOnce({
      cellErrors: { joinDate: 'unparseable joinDate "not-a-date"' },
      normalized: {},
    });

    const token = makeToken('hr');
    const res = await request(app.getHttpServer())
      .post('/admin/employees/import/validate')
      .set('Authorization', `Bearer ${token}`)
      .send({ rows: [{ email: 'alice@example.com', joinDate: 'not-a-date' }] });

    expect([200, 201]).toContain(res.status);
    expect(res.body.results[0].cellErrors.joinDate).toMatch(/unparseable/);
  });

  // Edge case: row with blank email is an error (cellErrors.email), not a warning
  it('returns cellErrors.email for row with blank email (edge case from grill)', async () => {
    mockValidateRow.mockResolvedValueOnce({
      cellErrors: { email: 'email required' },
      normalized: {},
    });

    const token = makeToken('hr');
    const res = await request(app.getHttpServer())
      .post('/admin/employees/import/validate')
      .set('Authorization', `Bearer ${token}`)
      .send({ rows: [{ email: ' ' }] });

    // A row with whitespace-only email goes through validate and returns cellErrors
    expect([200, 201]).toContain(res.status);
    expect(res.body.results[0].cellErrors.email).toBe('email required');
  });
});

// ─── Phase 3: POST /admin/employees/import/preview — allowedValues assertion ──

describe('POST /admin/employees/import/preview', () => {
  it('includes allowedValues with non-empty jobGrades, countries, and employmentStatuses', async () => {
    const token = makeToken('hr');

    // Stub parseSpreadsheet to return a minimal parsed sheet (bypasses real XLSX parsing)
    (stubImporter.parseSpreadsheet as ReturnType<typeof vi.fn>).mockReturnValueOnce({
      headers: ['email'],
      rows: [{ email: 'alice@example.com' }],
    });

    // Stub mapColumns to return a fixed mapping (bypasses LLM call)
    (stubImporter.mapColumns as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      mapping: { email: 'email' },
      confidence: 0.95,
    });

    // loadValidationCaches already stubbed to return STUB_CACHES (3 jobGrades, 3 countries)

    const res = await request(app.getHttpServer())
      .post('/admin/employees/import/preview')
      .set('Authorization', `Bearer ${token}`)
      // Supertest attach() sends multipart/form-data; we use a minimal CSV buffer
      .attach('file', Buffer.from('email\nalice@example.com'), {
        filename: 'employees.csv',
        contentType: 'text/csv',
      });

    expect([200, 201]).toContain(res.status);
    expect(Array.isArray(res.body.allowedValues?.jobGrades)).toBe(true);
    expect(res.body.allowedValues.jobGrades.length).toBeGreaterThan(0);
    expect(Array.isArray(res.body.allowedValues?.countries)).toBe(true);
    expect(res.body.allowedValues.countries.length).toBeGreaterThan(0);
    expect(Array.isArray(res.body.allowedValues?.employmentStatuses)).toBe(true);
    expect(res.body.allowedValues.employmentStatuses).toContain('permanent');
  });
});
