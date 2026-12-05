import * as path from 'node:path';
import { config as loadEnv } from 'dotenv';
loadEnv({ path: path.resolve(__dirname, '../../../.env') });

import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { eq, inArray } from 'drizzle-orm';
import * as argon2 from 'argon2';
import {
  users,
  employees,
  costCenters,
  claimCategories,
  perDiemRates,
  jobGrades,
  exchangeRates,
} from '@/db/schema';
import { seedVietnamPayroll } from '@/payroll/seed/payroll.vn';
import { seedIndonesiaPayroll } from '@/payroll/seed/payroll.id';
import { seedPublicHolidays } from '@/hr/holidays/seed-public-holidays';

export const PRD_COST_CENTERS = [
  'Board',
  'BD & Partnership',
  'Customer Success',
  'Engineering',
  'Finance',
  'Growth',
  'Human Resources',
  'Legal',
  'Risk & Compliance',
  'Marketing',
  'Product',
  'Investor Relation',
] as const;

interface SeedClaimCategory {
  code: string;
  nameEn: string;
  nameId: string;
  color: string;
  sortOrder: number;
}

// Codes match the PRD list. `transport`, `accom`, `meal`, `comm`, `other` are
// preserved from the legacy hardcoded list so historical claims still resolve.
// Legacy `office` is migrated to `office_supply` in 0004_claim_categories.sql.
export const PRD_CLAIM_CATEGORIES: readonly SeedClaimCategory[] = [
  {
    code: 'transport',
    nameEn: 'Transportation',
    nameId: 'Transportasi',
    color: '#0ea5e9',
    sortOrder: 10,
  },
  { code: 'accom', nameEn: 'Accommodation', nameId: 'Akomodasi', color: '#8b5cf6', sortOrder: 20 },
  {
    code: 'freight',
    nameEn: 'Freight & Courier',
    nameId: 'Kargo & Kurir',
    color: '#0284c7',
    sortOrder: 30,
  },
  {
    code: 'meal',
    nameEn: 'Meal Meeting',
    nameId: 'Makan & Rapat',
    color: '#f97316',
    sortOrder: 40,
  },
  {
    code: 'office_supply',
    nameEn: 'Office Supply',
    nameId: 'Perlengkapan Kantor',
    color: '#10b981',
    sortOrder: 50,
  },
  {
    code: 'office_equip',
    nameEn: 'Office Equipment',
    nameId: 'Peralatan Kantor',
    color: '#059669',
    sortOrder: 60,
  },
  {
    code: 'laptop',
    nameEn: 'Laptop Equipment',
    nameId: 'Peralatan Laptop',
    color: '#0891b2',
    sortOrder: 70,
  },
  {
    code: 'it_service',
    nameEn: 'IT Service',
    nameId: 'Layanan IT',
    color: '#1e40af',
    sortOrder: 80,
  },
  { code: 'marketing', nameEn: 'Marketing', nameId: 'Marketing', color: '#db2777', sortOrder: 90 },
  { code: 'advertising', nameEn: 'Advertising', nameId: 'Iklan', color: '#be123c', sortOrder: 100 },
  {
    code: 'comm',
    nameEn: 'Office Communication',
    nameId: 'Komunikasi & Internet',
    color: '#7c3aed',
    sortOrder: 110,
  },
  { code: 'legal', nameEn: 'Legal', nameId: 'Hukum', color: '#475569', sortOrder: 120 },
  { code: 'other', nameEn: 'Other', nameId: 'Lainnya', color: '#94a3b8', sortOrder: 999 },
];

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL missing');

  const email = process.env.BOOTSTRAP_ADMIN_EMAIL ?? 'admin@example.com';
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD ?? 'changeme12345';

  const pool = new Pool({ connectionString: url });
  const db = drizzle(pool);

  const existing = await db.select().from(users).where(eq(users.email, email)).limit(1);
  let adminUserId: string;
  if (existing.length > 0) {
    adminUserId = existing[0]!.id;
    console.log(`[seed] admin ${email} already exists (${adminUserId})`);
  } else {
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    const [created] = await db
      .insert(users)
      .values({ email, passwordHash, role: 'system_admin' })
      .returning({ id: users.id, email: users.email, role: users.role });
    adminUserId = created!.id;
    console.log(`[seed] created admin ${email} (${adminUserId}) password=${password}`);
  }

  const [existingEmployee] = await db
    .select({ id: employees.id })
    .from(employees)
    .where(eq(employees.email, email))
    .limit(1);
  let adminEmployeeId: string;
  if (existingEmployee) {
    adminEmployeeId = existingEmployee.id;
    console.log(`[seed] admin employee already exists (${adminEmployeeId})`);
  } else {
    const [createdEmployee] = await db
      .insert(employees)
      .values({
        employeeCode: 'RKS-ADMIN',
        fullName: 'System Admin',
        email,
        jobGrade: 'associate',
        employmentStatus: 'permanent',
        joinDate: new Date(),
        countryCode: 'ID',
        salaryCurrency: 'IDR',
      })
      .returning({ id: employees.id });
    adminEmployeeId = createdEmployee!.id;
    console.log(`[seed] created admin employee (${adminEmployeeId})`);
  }

  await db.update(users).set({ employeeId: adminEmployeeId }).where(eq(users.id, adminUserId));

  await seedCostCenters(db);
  await seedClaimCategories(db);
  await seedPerDiemRates(db);
  await seedJobGrades(db);
  // Lane 0 already seeded the country rows; FKs in payroll_constants etc.
  // depend on those rows existing.
  await seedVietnamPayroll(db);
  await seedIndonesiaPayroll(db);
  await seedPublicHolidays(db);
  await seedExchangeRates(db);

  await pool.end();
}

// Convention: HIGHER sort_order = MORE senior. Workflow's
// `job_grade_at_least` resolver picks the lowest-sort_order employee
// whose grade.sortOrder >= the step's target.
export const PRD_JOB_GRADES = [
  { code: 'c_level', name: 'C-Level', category: 'Leadership', sortOrder: 100 },
  { code: 'head_of_department', name: 'Head of Department', category: 'Leadership', sortOrder: 80 },
  { code: 'manager', name: 'Manager', category: 'Management', sortOrder: 60 },
  { code: 'executive', name: 'Executive', category: 'Individual Contributor', sortOrder: 40 },
  { code: 'associate', name: 'Associate', category: 'Individual Contributor', sortOrder: 20 },
] as const;

async function seedJobGrades(db: ReturnType<typeof drizzle>) {
  // Idempotent upsert — fixes any existing rows that were inserted with the
  // legacy (inverted) convention before the workflow engine upgrade.
  for (const g of PRD_JOB_GRADES) {
    await db
      .insert(jobGrades)
      .values({
        code: g.code,
        name: g.name,
        category: g.category,
        sortOrder: g.sortOrder,
        active: true,
      })
      .onConflictDoUpdate({
        target: jobGrades.code,
        set: { name: g.name, category: g.category, sortOrder: g.sortOrder, updatedAt: new Date() },
      });
  }

  console.log(`[seed] job grades: synced ${PRD_JOB_GRADES.length} baseline rows`);
}

const PRD_PER_DIEM_RATES = [
  { kind: 'domestic_daily', amount: 250_000, currency: 'IDR' },
  { kind: 'international_daily', amount: 500_000, currency: 'IDR' },
  { kind: 'vehicle_km', amount: 2_000, currency: 'IDR' },
] as const;

async function seedPerDiemRates(db: ReturnType<typeof drizzle>) {
  const existing = await db
    .select({ kind: perDiemRates.kind })
    .from(perDiemRates)
    .where(
      inArray(
        perDiemRates.kind,
        PRD_PER_DIEM_RATES.map((r) => r.kind),
      ),
    );
  const existingKinds = new Set(existing.map((r) => r.kind));
  const missing = PRD_PER_DIEM_RATES.filter((r) => !existingKinds.has(r.kind));
  if (missing.length === 0) {
    console.log(
      `[seed] per-diem rates: all ${PRD_PER_DIEM_RATES.length} PRD values already present`,
    );
    return;
  }
  await db
    .insert(perDiemRates)
    .values(missing.map((r) => ({ kind: r.kind, amount: r.amount, currency: r.currency })));

  console.log(
    `[seed] per-diem rates: inserted ${missing.length} (${missing.map((m) => m.kind).join(', ')})`,
  );
}

async function seedClaimCategories(db: ReturnType<typeof drizzle>) {
  const existing = await db
    .select({ code: claimCategories.code })
    .from(claimCategories)
    .where(
      inArray(
        claimCategories.code,
        PRD_CLAIM_CATEGORIES.map((c) => c.code),
      ),
    );
  const existingCodes = new Set(existing.map((r) => r.code));
  const missing = PRD_CLAIM_CATEGORIES.filter((c) => !existingCodes.has(c.code));
  if (missing.length === 0) {
    console.log(
      `[seed] claim categories: all ${PRD_CLAIM_CATEGORIES.length} PRD values already present`,
    );
    return;
  }
  await db.insert(claimCategories).values(missing);

  console.log(
    `[seed] claim categories: inserted ${missing.length} (${missing.map((m) => m.code).join(', ')})`,
  );
}

async function seedCostCenters(db: ReturnType<typeof drizzle>) {
  const existing = await db
    .select({ name: costCenters.name })
    .from(costCenters)
    .where(inArray(costCenters.name, PRD_COST_CENTERS as unknown as string[]));
  const existingNames = new Set(existing.map((r) => r.name));
  const missing = PRD_COST_CENTERS.filter((n) => !existingNames.has(n));
  if (missing.length === 0) {
    console.log(`[seed] cost centers: all ${PRD_COST_CENTERS.length} PRD values already present`);
    return;
  }
  await db.insert(costCenters).values(missing.map((name) => ({ name })));

  console.log(`[seed] cost centers: inserted ${missing.length} (${missing.join(', ')})`);
}

// Realistic 2026 mid-market rates (HR-13 scope: IDR, USD, VND).
// Both directions are seeded so convertAmount() can look up either pair.
// The seed admin user (system_admin) is always id-stable after first run.
const PRD_EXCHANGE_RATES = [
  { fromCurrency: 'USD', toCurrency: 'IDR', rate: '15500.00000000', effectiveDate: '2026-01-01' },
  { fromCurrency: 'IDR', toCurrency: 'USD', rate: '0.00006452', effectiveDate: '2026-01-01' },
  { fromCurrency: 'USD', toCurrency: 'VND', rate: '24500.00000000', effectiveDate: '2026-01-01' },
  { fromCurrency: 'VND', toCurrency: 'USD', rate: '0.00004082', effectiveDate: '2026-01-01' },
  { fromCurrency: 'IDR', toCurrency: 'VND', rate: '1.58000000', effectiveDate: '2026-01-01' },
  { fromCurrency: 'VND', toCurrency: 'IDR', rate: '0.63291139', effectiveDate: '2026-01-01' },
] as const;

async function seedExchangeRates(db: ReturnType<typeof drizzle>) {
  const [adminUser] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.role, 'system_admin'))
    .limit(1);
  if (!adminUser) {
    console.log('[seed] exchange rates: no system_admin found — skipping');
    return;
  }
  let inserted = 0;
  for (const r of PRD_EXCHANGE_RATES) {
    const result = await db
      .insert(exchangeRates)
      .values({ ...r, source: 'manual', createdBy: adminUser.id })
      .onConflictDoNothing()
      .returning({ id: exchangeRates.id });
    if (result.length > 0) inserted++;
  }

  console.log(
    `[seed] exchange rates: inserted ${inserted}, skipped ${PRD_EXCHANGE_RATES.length - inserted} (already exist)`,
  );
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
