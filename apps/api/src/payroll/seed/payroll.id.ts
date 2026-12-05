/**
 * Indonesia payroll seed — PMK 168/PMK.03/2023 (TER tables A/B/C) and UU HPP.
 *
 * References:
 *   TER tables: PMK No. 168/PMK.03/2023, Lampiran A/B/C
 *   Annual brackets: UU No. 7/2021 (HPP)
 *   BPJS Kesehatan: Perpres 64/2020 (employer 4% / employee 1%, cap IDR 12M)
 *   BPJS Ketenagakerjaan: PP 44/2015 + JP cap from BPJS TK annual notice 2024
 *
 * To update for a new fiscal year: bump `effectiveFrom` on the affected tables
 * and insert new rows — do NOT edit in place (the DB is append-only for brackets).
 */

import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { BracketTable, FormulaAst, PayrollComponent } from '@/payroll/payroll.types';
import { countries, payrollConstants, taxBrackets, payrollComponents } from '@/db/schema';

// ─── Re-exported seed type (no DB-generated id) ──────────────────────────────

export type ComponentSeed = Omit<PayrollComponent, 'id'>;

// ─── Constants ───────────────────────────────────────────────────────────────
// Record<string, number> so tests can do: new Map(Object.entries(ID_CONSTANTS))

export const ID_CONSTANTS: Record<string, number> = {
  // PTKP annual thresholds (IDR) — effective 2024
  ptkp_tk0: 54_000_000,
  ptkp_k0: 58_500_000,
  ptkp_k1: 63_000_000,
  ptkp_k2: 67_500_000,
  ptkp_k3: 72_000_000,

  // BPJS Kesehatan caps and rates
  bpjs_health_cap: 12_000_000,
  bpjs_health_emp_rate: 0.01,
  bpjs_health_er_rate: 0.04,

  // BPJS JHT rates (no cap)
  bpjs_jht_emp_rate: 0.02,
  bpjs_jht_er_rate: 0.037,

  // BPJS JP cap and rates
  bpjs_jp_cap: 9_559_600, // 2024 annual notice
  bpjs_jp_emp_rate: 0.01,
  bpjs_jp_er_rate: 0.02,

  // BPJS JKK and JKM (employer only)
  bpjs_jkk_er_rate: 0.0024, // default low-risk; admin can override per industry
  bpjs_jkm_er_rate: 0.003,

  // PTKP → TER table index mapping (0 = Table A, 1 = Table B, 2 = Table C).
  // Stored as constants so admins can remap without a code change.
  // Lookup key: 'ptkp_map_' + ptkpStatus.toLowerCase().replace(/\//g, '')
  ptkp_map_tk0: 0,
  ptkp_map_tk1: 0,
  ptkp_map_k0: 0,
  ptkp_map_k1: 0,
  ptkp_map_tk2: 1,
  ptkp_map_tk3: 1,
  ptkp_map_k2: 1,
  ptkp_map_k3: 1,
  ptkp_map_k4: 2,
};

// ─── Tax Bracket Tables ───────────────────────────────────────────────────────

export const ID_BRACKETS: BracketTable[] = [
  // ── TER Table A ──────────────────────────────────────────────────────────
  // Applies to: TK/0, TK/1, K/0, K/1  (ptkp_table_index = 0)
  // Source: PMK 168/PMK.03/2023, Lampiran A (verbatim)
  {
    code: 'id_ter_a_2024',
    countryCode: 'ID',
    kind: 'flat',
    effectiveFrom: '2024-01-01',
    rows: [
      { threshold: 0, rate: 0 },
      { threshold: 5_400_000, rate: 0.0025 },
      { threshold: 5_650_000, rate: 0.005 },
      { threshold: 5_950_000, rate: 0.0075 },
      { threshold: 6_300_000, rate: 0.01 },
      { threshold: 6_750_000, rate: 0.0125 },
      { threshold: 7_500_000, rate: 0.015 },
      { threshold: 8_550_000, rate: 0.0175 },
      { threshold: 9_650_000, rate: 0.02 },
      { threshold: 10_050_000, rate: 0.0225 },
      { threshold: 10_350_000, rate: 0.025 },
      { threshold: 10_700_000, rate: 0.03 },
      { threshold: 11_050_000, rate: 0.035 },
      { threshold: 11_600_000, rate: 0.04 },
      { threshold: 12_500_000, rate: 0.05 },
      { threshold: 13_750_000, rate: 0.06 },
      { threshold: 15_100_000, rate: 0.07 },
      { threshold: 16_950_000, rate: 0.08 },
      { threshold: 19_750_000, rate: 0.09 },
      { threshold: 24_150_000, rate: 0.1 },
      { threshold: 26_450_000, rate: 0.11 },
      { threshold: 28_000_000, rate: 0.12 },
      { threshold: 30_050_000, rate: 0.13 },
      { threshold: 32_400_000, rate: 0.14 },
      { threshold: 35_400_000, rate: 0.15 },
      { threshold: 39_100_000, rate: 0.16 },
      { threshold: 43_850_000, rate: 0.17 },
      { threshold: 47_800_000, rate: 0.18 },
      { threshold: 51_400_000, rate: 0.19 },
      { threshold: 56_300_000, rate: 0.2 },
      { threshold: 62_200_000, rate: 0.21 },
      { threshold: 68_600_000, rate: 0.22 },
      { threshold: 77_500_000, rate: 0.23 },
      { threshold: 89_000_000, rate: 0.24 },
      { threshold: 103_000_000, rate: 0.25 },
      { threshold: 125_000_000, rate: 0.26 },
      { threshold: 157_000_000, rate: 0.27 },
      { threshold: 206_000_000, rate: 0.28 },
      { threshold: 337_000_000, rate: 0.29 },
      { threshold: 454_000_000, rate: 0.3 },
      { threshold: 550_000_000, rate: 0.31 },
      { threshold: 695_000_000, rate: 0.32 },
      { threshold: 910_000_000, rate: 0.33 },
      { threshold: 1_400_000_000, rate: 0.34 },
    ],
  },

  // ── TER Table B ──────────────────────────────────────────────────────────
  // Applies to: TK/2, TK/3, K/2, K/3  (ptkp_table_index = 1)
  // Source: PMK 168/PMK.03/2023, Lampiran B (verbatim)
  {
    code: 'id_ter_b_2024',
    countryCode: 'ID',
    kind: 'flat',
    effectiveFrom: '2024-01-01',
    rows: [
      { threshold: 0, rate: 0 },
      { threshold: 6_200_000, rate: 0.0025 },
      { threshold: 6_500_000, rate: 0.005 },
      { threshold: 6_850_000, rate: 0.0075 },
      { threshold: 7_300_000, rate: 0.01 },
      { threshold: 9_200_000, rate: 0.0125 },
      { threshold: 10_750_000, rate: 0.015 },
      { threshold: 11_250_000, rate: 0.0175 },
      { threshold: 11_600_000, rate: 0.02 },
      { threshold: 12_600_000, rate: 0.0225 },
      { threshold: 13_600_000, rate: 0.025 },
      { threshold: 14_950_000, rate: 0.03 },
      { threshold: 16_400_000, rate: 0.04 },
      { threshold: 18_450_000, rate: 0.05 },
      { threshold: 21_850_000, rate: 0.06 },
      { threshold: 26_000_000, rate: 0.07 },
      { threshold: 27_700_000, rate: 0.08 },
      { threshold: 29_350_000, rate: 0.09 },
      { threshold: 31_450_000, rate: 0.1 },
      { threshold: 33_950_000, rate: 0.11 },
      { threshold: 37_100_000, rate: 0.12 },
      { threshold: 41_100_000, rate: 0.13 },
      { threshold: 45_800_000, rate: 0.14 },
      { threshold: 49_500_000, rate: 0.15 },
      { threshold: 53_800_000, rate: 0.16 },
      { threshold: 58_500_000, rate: 0.17 },
      { threshold: 64_000_000, rate: 0.18 },
      { threshold: 71_000_000, rate: 0.19 },
      { threshold: 80_000_000, rate: 0.2 },
      { threshold: 93_000_000, rate: 0.21 },
      { threshold: 109_000_000, rate: 0.22 },
      { threshold: 129_000_000, rate: 0.23 },
      { threshold: 163_000_000, rate: 0.24 },
      { threshold: 211_000_000, rate: 0.25 },
      { threshold: 374_000_000, rate: 0.26 },
      { threshold: 459_000_000, rate: 0.27 },
      { threshold: 555_000_000, rate: 0.28 },
      { threshold: 704_000_000, rate: 0.29 },
      { threshold: 957_000_000, rate: 0.3 },
      { threshold: 1_405_000_000, rate: 0.31 },
    ],
  },

  // ── TER Table C ──────────────────────────────────────────────────────────
  // Applies to: K/4 and above  (ptkp_table_index = 2)
  // Source: PMK 168/PMK.03/2023, Lampiran C (verbatim)
  {
    code: 'id_ter_c_2024',
    countryCode: 'ID',
    kind: 'flat',
    effectiveFrom: '2024-01-01',
    rows: [
      { threshold: 0, rate: 0 },
      { threshold: 6_600_000, rate: 0.0025 },
      { threshold: 6_950_000, rate: 0.005 },
      { threshold: 7_350_000, rate: 0.0075 },
      { threshold: 7_800_000, rate: 0.01 },
      { threshold: 8_850_000, rate: 0.0125 },
      { threshold: 9_800_000, rate: 0.015 },
      { threshold: 10_950_000, rate: 0.0175 },
      { threshold: 11_200_000, rate: 0.02 },
      { threshold: 12_050_000, rate: 0.0225 },
      { threshold: 12_950_000, rate: 0.025 },
      { threshold: 14_150_000, rate: 0.03 },
      { threshold: 15_550_000, rate: 0.04 },
      { threshold: 17_050_000, rate: 0.05 },
      { threshold: 19_500_000, rate: 0.06 },
      { threshold: 22_700_000, rate: 0.07 },
      { threshold: 26_600_000, rate: 0.08 },
      { threshold: 28_100_000, rate: 0.09 },
      { threshold: 30_100_000, rate: 0.1 },
      { threshold: 32_600_000, rate: 0.11 },
      { threshold: 35_400_000, rate: 0.12 },
      { threshold: 38_900_000, rate: 0.13 },
      { threshold: 43_000_000, rate: 0.14 },
      { threshold: 47_400_000, rate: 0.15 },
      { threshold: 51_200_000, rate: 0.16 },
      { threshold: 55_800_000, rate: 0.17 },
      { threshold: 60_400_000, rate: 0.18 },
      { threshold: 66_700_000, rate: 0.19 },
      { threshold: 74_500_000, rate: 0.2 },
      { threshold: 86_200_000, rate: 0.21 },
      { threshold: 100_200_000, rate: 0.22 },
      { threshold: 117_800_000, rate: 0.23 },
      { threshold: 136_500_000, rate: 0.24 },
      { threshold: 220_000_000, rate: 0.25 },
      { threshold: 394_000_000, rate: 0.26 },
      { threshold: 482_000_000, rate: 0.27 },
      { threshold: 582_000_000, rate: 0.28 },
      { threshold: 734_000_000, rate: 0.29 },
      { threshold: 995_000_000, rate: 0.3 },
      { threshold: 1_462_000_000, rate: 0.31 },
    ],
  },

  // ── Year-end progressive (not used in monthly TER; seeded for completeness) ──
  // Source: UU No. 7/2021 (HPP), used in December annual reconciliation.
  {
    code: 'id_pph21_yearend_2024',
    countryCode: 'ID',
    kind: 'marginal',
    effectiveFrom: '2024-01-01',
    rows: [
      { threshold: 0, rate: 0.05 },
      { threshold: 60_000_000, rate: 0.15 },
      { threshold: 250_000_000, rate: 0.25 },
      { threshold: 500_000_000, rate: 0.3 },
      { threshold: 5_000_000_000, rate: 0.35 },
    ],
  },
];

// ─── Components ───────────────────────────────────────────────────────────────
// Display order determines evaluation order; earlier components must be computed
// before they can be referenced by later ones via op:'var'.

const PPH21_MONTHLY_FORMULA: FormulaAst = {
  op: 'if',
  cond: {
    op: 'eq',
    args: [
      { op: 'employee_field', name: 'ptkp_table_index' },
      { op: 'const', value: 0 },
    ],
  },
  then: {
    op: 'rate_lookup_flat',
    value: { op: 'var', name: 'gross_salary' },
    table: 'id_ter_a_2024',
  },
  else: {
    op: 'if',
    cond: {
      op: 'eq',
      args: [
        { op: 'employee_field', name: 'ptkp_table_index' },
        { op: 'const', value: 1 },
      ],
    },
    then: {
      op: 'rate_lookup_flat',
      value: { op: 'var', name: 'gross_salary' },
      table: 'id_ter_b_2024',
    },
    else: {
      op: 'rate_lookup_flat',
      value: { op: 'var', name: 'gross_salary' },
      table: 'id_ter_c_2024',
    },
  },
};

export const ID_COMPONENTS: ComponentSeed[] = [
  {
    countryCode: 'ID',
    code: 'gross_salary',
    name: 'Gross Salary',
    kind: 'earning',
    formula: { op: 'employee_field', name: 'base_salary' },
    displayOrder: 10,
    active: true,
  },
  {
    countryCode: 'ID',
    code: 'bpjs_health_emp',
    name: 'BPJS Kesehatan (Employee 1%)',
    kind: 'deduction',
    formula: {
      op: 'multiply',
      args: [
        {
          op: 'min',
          args: [
            { op: 'var', name: 'gross_salary' },
            { op: 'constant', key: 'bpjs_health_cap' },
          ],
        },
        { op: 'constant', key: 'bpjs_health_emp_rate' },
      ],
    },
    displayOrder: 100,
    active: true,
  },
  {
    countryCode: 'ID',
    code: 'bpjs_health_er',
    name: 'BPJS Kesehatan (Employer 4%)',
    kind: 'employer_cost',
    formula: {
      op: 'multiply',
      args: [
        {
          op: 'min',
          args: [
            { op: 'var', name: 'gross_salary' },
            { op: 'constant', key: 'bpjs_health_cap' },
          ],
        },
        { op: 'constant', key: 'bpjs_health_er_rate' },
      ],
    },
    displayOrder: 110,
    active: true,
  },
  {
    countryCode: 'ID',
    code: 'bpjs_jht_emp',
    name: 'BPJS JHT (Employee 2%)',
    kind: 'deduction',
    formula: {
      op: 'multiply',
      args: [
        { op: 'var', name: 'gross_salary' },
        { op: 'constant', key: 'bpjs_jht_emp_rate' },
      ],
    },
    displayOrder: 120,
    active: true,
  },
  {
    countryCode: 'ID',
    code: 'bpjs_jht_er',
    name: 'BPJS JHT (Employer 3.7%)',
    kind: 'employer_cost',
    formula: {
      op: 'multiply',
      args: [
        { op: 'var', name: 'gross_salary' },
        { op: 'constant', key: 'bpjs_jht_er_rate' },
      ],
    },
    displayOrder: 130,
    active: true,
  },
  {
    countryCode: 'ID',
    code: 'bpjs_jp_emp',
    name: 'BPJS JP (Employee 1%)',
    kind: 'deduction',
    formula: {
      op: 'multiply',
      args: [
        {
          op: 'min',
          args: [
            { op: 'var', name: 'gross_salary' },
            { op: 'constant', key: 'bpjs_jp_cap' },
          ],
        },
        { op: 'constant', key: 'bpjs_jp_emp_rate' },
      ],
    },
    displayOrder: 140,
    active: true,
  },
  {
    countryCode: 'ID',
    code: 'bpjs_jp_er',
    name: 'BPJS JP (Employer 2%)',
    kind: 'employer_cost',
    formula: {
      op: 'multiply',
      args: [
        {
          op: 'min',
          args: [
            { op: 'var', name: 'gross_salary' },
            { op: 'constant', key: 'bpjs_jp_cap' },
          ],
        },
        { op: 'constant', key: 'bpjs_jp_er_rate' },
      ],
    },
    displayOrder: 150,
    active: true,
  },
  {
    countryCode: 'ID',
    code: 'bpjs_jkk_er',
    name: 'BPJS JKK (Employer 0.24%)',
    kind: 'employer_cost',
    formula: {
      op: 'multiply',
      args: [
        { op: 'var', name: 'gross_salary' },
        { op: 'constant', key: 'bpjs_jkk_er_rate' },
      ],
    },
    displayOrder: 160,
    active: true,
  },
  {
    countryCode: 'ID',
    code: 'bpjs_jkm_er',
    name: 'BPJS JKM (Employer 0.3%)',
    kind: 'employer_cost',
    formula: {
      op: 'multiply',
      args: [
        { op: 'var', name: 'gross_salary' },
        { op: 'constant', key: 'bpjs_jkm_er_rate' },
      ],
    },
    displayOrder: 170,
    active: true,
  },
  {
    countryCode: 'ID',
    code: 'pph21_monthly',
    name: 'PPh 21 Monthly (TER)',
    kind: 'deduction',
    formula: PPH21_MONTHLY_FORMULA,
    displayOrder: 200,
    active: true,
  },
  // net_pay = gross - bpjs_health_emp - bpjs_jht_emp - bpjs_jp_emp - pph21_monthly
  // Employer costs (health_er, jht_er, jp_er, jkk_er, jkm_er) are NOT deducted from net.
  {
    countryCode: 'ID',
    code: 'net_pay',
    name: 'Net Pay',
    kind: 'computed',
    formula: {
      op: 'subtract',
      args: [
        {
          op: 'subtract',
          args: [
            {
              op: 'subtract',
              args: [
                {
                  op: 'subtract',
                  args: [
                    { op: 'var', name: 'gross_salary' },
                    { op: 'var', name: 'bpjs_health_emp' },
                  ],
                },
                { op: 'var', name: 'bpjs_jht_emp' },
              ],
            },
            { op: 'var', name: 'bpjs_jp_emp' },
          ],
        },
        { op: 'var', name: 'pph21_monthly' },
      ],
    },
    displayOrder: 900,
    active: true,
  },
];

// ─── Seeder ───────────────────────────────────────────────────────────────────

const EFFECTIVE_FROM = '2024-01-01';

export async function seedIndonesiaPayroll(db: NodePgDatabase): Promise<void> {
  // 1. Country row
  await db
    .insert(countries)
    .values({ code: 'ID', name: 'Indonesia', currency: 'IDR' })
    .onConflictDoUpdate({
      target: countries.code,
      set: { name: 'Indonesia', currency: 'IDR' },
    });

  // 2. Constants — upsert each key/effective_from pair
  for (const [key, value] of Object.entries(ID_CONSTANTS)) {
    await db
      .insert(payrollConstants)
      .values({
        countryCode: 'ID',
        key,
        value: String(value),
        effectiveFrom: EFFECTIVE_FROM,
        note: 'seeded by payroll.id.ts',
      })
      .onConflictDoUpdate({
        target: [
          payrollConstants.countryCode,
          payrollConstants.key,
          payrollConstants.effectiveFrom,
        ],
        set: { value: String(value) },
      });
  }

  // 3. Bracket tables — upsert by (code, effective_from)
  for (const bracket of ID_BRACKETS) {
    await db
      .insert(taxBrackets)
      .values({
        code: bracket.code,
        countryCode: 'ID',
        kind: bracket.kind,
        effectiveFrom: bracket.effectiveFrom,
        rows: bracket.rows,
      })
      .onConflictDoUpdate({
        target: [taxBrackets.code, taxBrackets.effectiveFrom],
        set: { rows: bracket.rows, kind: bracket.kind },
      });
  }

  // 4. Components — upsert by (country_code, code)
  for (const component of ID_COMPONENTS) {
    await db
      .insert(payrollComponents)
      .values({
        countryCode: 'ID',
        code: component.code,
        name: component.name,
        kind: component.kind,
        formula: component.formula as unknown,
        displayOrder: component.displayOrder,
        active: component.active,
      })
      .onConflictDoUpdate({
        target: [payrollComponents.countryCode, payrollComponents.code],
        set: {
          name: component.name,
          kind: component.kind,
          formula: component.formula as unknown,
          displayOrder: component.displayOrder,
          active: component.active,
          updatedAt: new Date(),
        },
      });
  }

  console.log(
    `[seed] Indonesia payroll: ${Object.keys(ID_CONSTANTS).length} constants, ` +
      `${ID_BRACKETS.length} bracket tables, ${ID_COMPONENTS.length} components`,
  );
}
