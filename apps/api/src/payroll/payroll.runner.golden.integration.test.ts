/**
 * Runner-level golden baseline (T10 — the M1 replacement receipt).
 *
 * The unit goldens in `seed/payroll.id.test.ts` and `seed/payroll.vn.test.ts`
 * evaluate components directly in displayOrder — no `calculatePayslip`, no
 * topo-sort, and no `round2`. They never traverse `PayrollRunner.calculate`,
 * the code path that actually produces a persisted payslip. This test drives
 * a real pay run through the runner for one seeded ID case and one seeded VN
 * case, decrypts the persisted `payslip_lines` amounts, and pins them against
 * the same golden numbers the unit tests already assert — but rounded and
 * persisted the way production actually does it.
 *
 * MR A does not touch the runner. This baseline exists so MR B (which does)
 * has something to diff against.
 */

import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  startPostgresContainer,
  stopPostgresContainer,
  type ContainerHandle,
} from '@test/postgres-container';
import { bootIntegrationApp, shutdownIntegrationApp, type IntegrationApp } from '@test/app-factory';
import { DB, type Db } from '@/db/db.module';
import { CRYPTO_PROVIDER, type CryptoProvider } from '@/crypto/crypto.port';
import {
  employees,
  employeePayrollProfiles,
  jobGrades,
  payRuns,
  payslips,
  payslipLines,
} from '@/db/schema';
import { PayrollRunner } from '@/payroll/payroll.runner';
import { seedIndonesiaPayroll } from '@/payroll/seed/payroll.id';
import { seedVietnamPayroll } from '@/payroll/seed/payroll.vn';

// Period falls after VN's 2024-07-01 baseline and before its 2026-01-01
// override, so `loadConstants`/`loadBrackets` resolve the same table the
// unit golden's 2024 `calculateAt` era exercises (see payroll.vn.test.ts).
const PERIOD = '2025-06';

async function decryptPayslipLines(
  db: Db,
  crypto: CryptoProvider,
  payRunId: string,
  employeeId: string,
): Promise<Map<string, number>> {
  const [slip] = await db
    .select()
    .from(payslips)
    .where(eq(payslips.payRunId, payRunId))
    .then((rows) => rows.filter((r) => r.employeeId === employeeId));
  if (!slip) throw new Error(`no payslip for employee ${employeeId} in run ${payRunId}`);

  const lines = await db.select().from(payslipLines).where(eq(payslipLines.payslipId, slip.id));
  const amounts = new Map<string, number>();
  for (const line of lines) {
    const amount = await crypto.decryptNumber('payslip', line.amountEncrypted, line.keyId);
    amounts.set(line.componentCode, amount);
  }
  return amounts;
}

async function insertEmployee(db: Db, countryCode: string, employeeCode: string): Promise<string> {
  const [row] = await db
    .insert(employees)
    .values({
      employeeCode,
      fullName: `Golden ${employeeCode}`,
      email: `${employeeCode.toLowerCase()}@golden.test`,
      jobGrade: 'IC1',
      employmentStatus: 'permanent',
      joinDate: new Date('2024-01-01'),
      countryCode,
      active: true,
    })
    .returning({ id: employees.id });
  return row!.id;
}

describe('PayrollRunner.calculate — runner-level golden baseline', () => {
  let container: ContainerHandle;
  let integration: IntegrationApp;
  let db: Db;
  let crypto: CryptoProvider;
  let runner: PayrollRunner;

  beforeAll(async () => {
    container = await startPostgresContainer();
    integration = await bootIntegrationApp(container, { s3Stub: true, stubQueues: true });
    db = integration.app.get<Db>(DB);
    crypto = integration.app.get<CryptoProvider>(CRYPTO_PROVIDER);
    runner = integration.app.get(PayrollRunner);

    await seedIndonesiaPayroll(db);
    await seedVietnamPayroll(db);

    // employees.job_grade FK — the seeds above don't touch job_grades.
    await db
      .insert(jobGrades)
      .values({ code: 'IC1', name: 'Individual Contributor 1', category: 'ic' })
      .onConflictDoNothing();
  }, 120_000);

  afterAll(async () => {
    if (integration) await shutdownIntegrationApp(integration);
    if (container) await stopPostgresContainer(container);
  });

  // ── ID Case 1 — mirrors seed/payroll.id.test.ts:56-82 (TK/0, gross 8,000,000) ──

  it('ID: TK/0, gross 8,000,000 — persisted lines match golden after round2', async () => {
    const employeeId = await insertEmployee(db, 'ID', `GOLD-ID-${Date.now()}`);
    const salaryEnc = await crypto.encryptNumber('salary', 8_000_000);
    await db.insert(employeePayrollProfiles).values({
      employeeId,
      countryCode: 'ID',
      baseSalaryEncrypted: salaryEnc.ciphertext,
      keyId: salaryEnc.keyId,
      ptkpStatus: 'TK/0',
      dependents: 0,
      regionCode: '',
    });

    const [run] = await db
      .insert(payRuns)
      .values({ countryCode: 'ID', period: PERIOD, createdBy: randomUUID() })
      .returning({ id: payRuns.id });
    const payRunId = run!.id;

    const result = await runner.calculate(payRunId);
    expect(result.errors).toEqual([]);

    const amounts = await decryptPayslipLines(db, crypto, payRunId, employeeId);

    // Golden values mirror seed/payroll.id.test.ts:59-82 (Case 1). The runner
    // persists round2(amount), so bpjs_jht_er/bpjs_jkk_er — which the unit
    // golden can only pin with toBeCloseTo(…, 0) due to float carry from
    // 8,000,000 * 0.037 — land on exact integers here.
    expect(amounts.get('gross_salary')).toBe(8_000_000);
    expect(amounts.get('bpjs_health_emp')).toBe(80_000);
    expect(amounts.get('bpjs_jht_emp')).toBe(160_000);
    expect(amounts.get('bpjs_jp_emp')).toBe(80_000);
    expect(amounts.get('bpjs_health_er')).toBe(320_000);
    expect(amounts.get('bpjs_jht_er')).toBe(296_000);
    expect(amounts.get('bpjs_jp_er')).toBe(160_000);
    expect(amounts.get('bpjs_jkk_er')).toBe(19_200);
    expect(amounts.get('bpjs_jkm_er')).toBe(24_000);
    expect(amounts.get('pph21_monthly')).toBe(120_000);
    expect(amounts.get('net_pay')).toBe(7_560_000);
  }, 30_000);

  // ── VN Case 1 — mirrors seed/payroll.vn.test.ts:62-76 (Region I, 0 deps, 15M) ──

  it('VN: Region I, 0 deps, gross 15,000,000 — persisted lines match golden after round2', async () => {
    const employeeId = await insertEmployee(db, 'VN', `GOLD-VN-${Date.now()}`);
    const salaryEnc = await crypto.encryptNumber('salary', 15_000_000);
    await db.insert(employeePayrollProfiles).values({
      employeeId,
      countryCode: 'VN',
      baseSalaryEncrypted: salaryEnc.ciphertext,
      keyId: salaryEnc.keyId,
      ptkpStatus: '',
      dependents: 0,
      regionCode: 'I',
    });

    const [run] = await db
      .insert(payRuns)
      .values({ countryCode: 'VN', period: PERIOD, createdBy: randomUUID() })
      .returning({ id: payRuns.id });
    const payRunId = run!.id;

    const result = await runner.calculate(payRunId);
    expect(result.errors).toEqual([]);

    const amounts = await decryptPayslipLines(db, crypto, payRunId, employeeId);

    // Golden values mirror seed/payroll.vn.test.ts:62-76 (2024 Case 1).
    expect(amounts.get('bhxh_emp')).toBe(1_200_000);
    expect(amounts.get('bhyt_emp')).toBe(225_000);
    expect(amounts.get('bhtn_emp')).toBe(150_000);
    expect(amounts.get('taxable_income')).toBe(2_425_000);
    expect(amounts.get('pit_monthly')).toBe(121_250);
    expect(amounts.get('net_pay')).toBe(13_303_750);

    // Run-level totals, aggregated by the runner over decrypted payslip totals.
    expect(result.totalGross).toBe(15_000_000);
    expect(result.totalNet).toBe(13_303_750);
  }, 30_000);
});
