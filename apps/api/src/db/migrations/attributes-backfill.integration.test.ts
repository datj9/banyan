/**
 * Integration test for migration 0073 — `country_payroll_attributes`,
 * `employee_payroll_attributes`, and the `ptkp_status`/`region_code` backfill.
 *
 * `startPostgresContainer()` applies every migration, including 0073's own
 * seed + backfill INSERT statements, against a container that has no
 * employees yet — so that backfill is a no-op on a fresh DB. This test
 * inserts employees/profiles AFTER the container starts, then re-executes
 * the two backfill statements via the raw pool to prove: (1) they are
 * idempotent, and (2) invariant H2 holds — a VN employee at the schema
 * default `ptkp_status = 'TK/0'` never acquires an ID attribute.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { eq } from 'drizzle-orm';
import {
  startPostgresContainer,
  stopPostgresContainer,
  type ContainerHandle,
} from '@test/postgres-container';
import {
  employees,
  employeePayrollProfiles,
  employeePayrollAttributes,
  countryPayrollAttributes,
  payslipLines,
  payslips,
  payRuns,
} from '@/db/schema';

const BACKFILL_PTKP = `
  INSERT INTO employee_payroll_attributes (employee_id, key, value)
  SELECT employee_id, 'ptkp_status', ptkp_status
    FROM employee_payroll_profiles
   WHERE country_code = 'ID' AND ptkp_status <> ''
     AND ptkp_status IN ('TK/0','TK/1','TK/2','TK/3','K/0','K/1','K/2','K/3','K/4')
  ON CONFLICT (employee_id, key) DO NOTHING;
`;

const BACKFILL_REGION = `
  INSERT INTO employee_payroll_attributes (employee_id, key, value)
  SELECT employee_id, 'region_code', region_code
    FROM employee_payroll_profiles
   WHERE country_code = 'VN' AND region_code <> ''
     AND region_code IN ('I','II','III','IV')
  ON CONFLICT (employee_id, key) DO NOTHING;
`;

function employeeFixture(overrides: {
  employeeCode: string;
  fullName: string;
  email: string;
  countryCode: string;
}) {
  return {
    ...overrides,
    jobGrade: 'associate',
    employmentStatus: 'permanent' as const,
    joinDate: new Date('2024-01-01'),
  };
}

describe('migration 0073 — attribute schema + backfill', () => {
  let container: ContainerHandle;
  let pool: Pool;
  let db: ReturnType<typeof drizzle>;

  beforeAll(async () => {
    container = await startPostgresContainer();
    pool = new Pool({ connectionString: container.url });
    db = drizzle(pool);
  }, 120_000);

  afterAll(async () => {
    if (pool) await pool.end();
    if (container) await stopPostgresContainer(container);
  });

  it('seeds the ID and VN country attribute schema at migration time', async () => {
    const rows = await db
      .select()
      .from(countryPayrollAttributes)
      .orderBy(countryPayrollAttributes.countryCode, countryPayrollAttributes.displayOrder);

    expect(rows.map((row) => [row.countryCode, row.key])).toEqual([
      ['ID', 'ptkp_status'],
      ['VN', 'region_code'],
    ]);

    const ptkp = rows.find((row) => row.countryCode === 'ID' && row.key === 'ptkp_status');
    expect(ptkp?.enumValues).toEqual([
      'TK/0',
      'TK/1',
      'TK/2',
      'TK/3',
      'K/0',
      'K/1',
      'K/2',
      'K/3',
      'K/4',
    ]);
    // required: false in MR A — see 0073's seed comment. Requiredness moves
    // to MR B once employee_payroll_attributes becomes the write source.
    expect(ptkp?.required).toBe(false);
  });

  it('defaults formula_version to 1 on a row inserted without the column', async () => {
    const [payRun] = await db
      .insert(payRuns)
      .values({
        countryCode: 'ID',
        period: '2026-01',
        createdBy: '00000000-0000-0000-0000-000000000000',
      })
      .returning();
    const [employee] = await db
      .insert(employees)
      .values(
        employeeFixture({
          employeeCode: 'FV-1',
          fullName: 'Formula Version Fixture',
          email: 'formula-version-fixture@example.com',
          countryCode: 'ID',
        }),
      )
      .returning();
    const [payslip] = await db
      .insert(payslips)
      .values({
        payRunId: payRun.id,
        employeeId: employee.id,
        currency: 'IDR',
        grossEncrypted: 'x',
        totalDeductionsEncrypted: 'x',
        totalEmployerCostEncrypted: 'x',
        netPayEncrypted: 'x',
        keyId: 'test-key',
      })
      .returning();

    await db.insert(payslipLines).values({
      payslipId: payslip.id,
      componentCode: 'gross_salary',
      kind: 'earning',
      amountEncrypted: 'x',
      formulaSnapshot: { op: 'const', value: 1 },
      inputsSnapshotEncrypted: 'x',
      keyId: 'test-key',
      displayOrder: 10,
    });

    const [line] = await db
      .select({ formulaVersion: payslipLines.formulaVersion })
      .from(payslipLines)
      .where(eq(payslipLines.payslipId, payslip.id));

    expect(line.formulaVersion).toBe(1);
  });

  it('backfills only employees with a non-empty legacy value, respecting H2', async () => {
    const idEmployee = employeeFixture({
      employeeCode: 'BF-ID',
      fullName: 'ID Employee With PTKP',
      email: 'bf-id@example.com',
      countryCode: 'ID',
    });
    const vnEmployee = employeeFixture({
      employeeCode: 'BF-VN',
      fullName: 'VN Employee With Region',
      email: 'bf-vn@example.com',
      countryCode: 'VN',
    });
    const idEmployeeNoPtkp = employeeFixture({
      employeeCode: 'BF-ID-EMPTY',
      fullName: 'ID Employee Never Given PTKP',
      email: 'bf-id-empty@example.com',
      countryCode: 'ID',
    });

    const [idRow, vnRow, idEmptyRow] = await db
      .insert(employees)
      .values([idEmployee, vnEmployee, idEmployeeNoPtkp])
      .returning();

    await db.insert(employeePayrollProfiles).values([
      {
        employeeId: idRow.id,
        countryCode: 'ID',
        baseSalaryEncrypted: 'x',
        keyId: 'test-key',
        ptkpStatus: 'K/2',
      },
      {
        employeeId: vnRow.id,
        countryCode: 'VN',
        baseSalaryEncrypted: 'x',
        keyId: 'test-key',
        regionCode: 'II',
        ptkpStatus: 'TK/0', // schema default, must NOT become an attribute row
      },
      {
        employeeId: idEmptyRow.id,
        countryCode: 'ID',
        baseSalaryEncrypted: 'x',
        keyId: 'test-key',
        ptkpStatus: '',
      },
    ]);

    // Re-run the backfill (idempotent — mirrors what MR B does at cutover).
    await pool.query(BACKFILL_PTKP);
    await pool.query(BACKFILL_REGION);
    await pool.query(BACKFILL_PTKP);
    await pool.query(BACKFILL_REGION);

    const rows = await db
      .select()
      .from(employeePayrollAttributes)
      .where(eq(employeePayrollAttributes.employeeId, idRow.id));
    expect(rows).toEqual([
      expect.objectContaining({ employeeId: idRow.id, key: 'ptkp_status', value: 'K/2' }),
    ]);

    const vnRows = await db
      .select()
      .from(employeePayrollAttributes)
      .where(eq(employeePayrollAttributes.employeeId, vnRow.id));
    expect(vnRows).toEqual([
      expect.objectContaining({ employeeId: vnRow.id, key: 'region_code', value: 'II' }),
    ]);

    const emptyRows = await db
      .select()
      .from(employeePayrollAttributes)
      .where(eq(employeePayrollAttributes.employeeId, idEmptyRow.id));
    expect(emptyRows).toEqual([]);

    // Clean invariant for MR B: every employee who has a value for a
    // country's declared key gets exactly one row for it — no more, no
    // fewer, and no key outside the country's declared set. `dependents` is
    // deliberately excluded from country_payroll_attributes (see 0073's
    // seed comment), so it must produce zero rows despite being populated.
    const declaredKeys = await db.select().from(countryPayrollAttributes);
    for (const employeeId of [idRow.id, vnRow.id]) {
      const attributeRows = await db
        .select()
        .from(employeePayrollAttributes)
        .where(eq(employeePayrollAttributes.employeeId, employeeId));
      const declaredKeysForCountry = declaredKeys
        .filter((declared) => declared.countryCode === (employeeId === idRow.id ? 'ID' : 'VN'))
        .map((declared) => declared.key);
      expect(attributeRows).toHaveLength(declaredKeysForCountry.length);
      expect(attributeRows.every((row) => declaredKeysForCountry.includes(row.key))).toBe(true);
      expect(attributeRows.some((row) => row.key === 'dependents')).toBe(false);
    }
  });

  it('backfills zero rows for a legacy value outside the declared enum (N4)', async () => {
    // become-employee.controller.ts never validated ptkpStatus/regionCode, so
    // a historical typo can sit in employee_payroll_profiles. The backfill
    // must not carry that typo into employee_payroll_attributes, where the
    // new validation would reject it on the employee's next edit.
    const idEmployeeBadPtkp = employeeFixture({
      employeeCode: 'BF-ID-INVALID',
      fullName: 'ID Employee With Invalid Legacy PTKP',
      email: 'bf-id-invalid@example.com',
      countryCode: 'ID',
    });
    const vnEmployeeBadRegion = employeeFixture({
      employeeCode: 'BF-VN-INVALID',
      fullName: 'VN Employee With Invalid Legacy Region',
      email: 'bf-vn-invalid@example.com',
      countryCode: 'VN',
    });

    const [idBadRow, vnBadRow] = await db
      .insert(employees)
      .values([idEmployeeBadPtkp, vnEmployeeBadRegion])
      .returning();

    await db.insert(employeePayrollProfiles).values([
      {
        employeeId: idBadRow.id,
        countryCode: 'ID',
        baseSalaryEncrypted: 'x',
        keyId: 'test-key',
        ptkpStatus: 'INVALID',
      },
      {
        employeeId: vnBadRow.id,
        countryCode: 'VN',
        baseSalaryEncrypted: 'x',
        keyId: 'test-key',
        regionCode: 'V',
      },
    ]);

    await pool.query(BACKFILL_PTKP);
    await pool.query(BACKFILL_REGION);

    const idBadRows = await db
      .select()
      .from(employeePayrollAttributes)
      .where(eq(employeePayrollAttributes.employeeId, idBadRow.id));
    expect(idBadRows).toEqual([]);

    const vnBadRows = await db
      .select()
      .from(employeePayrollAttributes)
      .where(eq(employeePayrollAttributes.employeeId, vnBadRow.id));
    expect(vnBadRows).toEqual([]);
  });
});
