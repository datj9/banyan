// Vietnam payroll seed (Lane B). All values are data — no business logic in
// code. Sources cited inline so the next maintainer can re-verify against
// the regulations when rates change.
//
// References:
//   - PIT brackets (7-band): Law on PIT 04/2007/QH12, Schedule 1
//   - PIT brackets (5-band, 2026): Amended PIT Law (effective 2026-01-01)
//   - 2020 personal/dependent deductions: Resolution 954/2020/UBTVQH14
//   - 2026 deductions: Amended PIT Law (effective 2026-01-01)
//   - Social insurance rates: Law on Social Insurance 58/2014/QH13
//   - Reference salary (mức tham chiếu): Social Insurance Law (amended,
//     effective 2025-07-01) — replaces lương cơ sở. BHXH/BHYT contribution
//     cap is 20× this; initial value 2,340,000 matches the prior base salary.
//   - 2024 regional minimum wage: Decree 74/2024/NĐ-CP (2024-07-01)
//   - 2026 regional minimum wage: Decree 293/2025/NĐ-CP (2026-01-01)

import { sql } from 'drizzle-orm';
import type { drizzle } from 'drizzle-orm/node-postgres';
import { payrollConstants, taxBrackets, payrollComponents } from '@/db/schema';
import type { BracketTable, FormulaAst, PayrollComponent } from '@/payroll/payroll.types';

const VN = 'VN';
const EFFECTIVE_FROM = '2024-07-01';
const EFFECTIVE_FROM_2026 = '2026-01-01';

// ─── Constants ──────────────────────────────────────────────────────────────
// Includes region_map_* entries so deriveEmployeeIndices() can resolve
// region_code → region_index without any hardcoded mapping in code.

export const VN_CONSTANTS: Record<string, number> = {
  personal_deduction: 11_000_000, // VND/month, self (2020-2025)
  dependent_deduction: 4_400_000, // VND/month/dep (2020-2025)
  min_wage_region_1: 4_960_000, // Decree 74/2024 — Region I
  min_wage_region_2: 4_410_000, // Region II
  min_wage_region_3: 3_860_000, // Region III
  min_wage_region_4: 3_450_000, // Region IV
  reference_salary: 2_340_000, // mức tham chiếu — BHXH/BHYT cap base
  social_insurance_cap_multiplier: 20, // 20× cap multiplier
  bhxh_emp_rate: 0.08, // 8%  employee
  bhxh_er_rate: 0.175, // 17.5% employer
  bhyt_emp_rate: 0.015, // 1.5% employee
  bhyt_er_rate: 0.03, // 3%   employer
  bhtn_emp_rate: 0.01, // 1%   employee
  bhtn_er_rate: 0.01, // 1%   employer
  // Region code → numeric index. Generic deriveEmployeeIndices() looks these
  // up by key 'region_map_<lowercase region code>'. Adding Region V = add a
  // new constant here, plus extend the region_min_wage formula. No code change.
  region_map_i: 0,
  region_map_ii: 1,
  region_map_iii: 2,
  region_map_iv: 3,
};

// 2026-01-01 overrides. Only keys whose values changed need to appear here;
// the runner picks the most-recent effective_from per key, so unchanged keys
// (rates, region_map_*, reference_salary, multiplier) keep their 2024 values.
//
// Source: Amended PIT Law (effective 2026-01-01) for personal/dependent
// deductions; Decree 293/2025/NĐ-CP for regional minimum wages.
export const VN_CONSTANTS_2026: Record<string, number> = {
  personal_deduction: 15_500_000,
  dependent_deduction: 6_200_000,
  min_wage_region_1: 5_310_000,
  min_wage_region_2: 4_730_000,
  min_wage_region_3: 4_140_000,
  min_wage_region_4: 3_700_000,
};

// ─── Tax brackets ───────────────────────────────────────────────────────────

// Two effective tables share the same code so the engine's "most recent
// effective_from per code" lookup automatically switches at 2026-01-01.
// Pre-2026 runs keep the 7-bracket structure; 2026+ runs use the 5-bracket
// structure from the amended PIT Law.
export const VN_BRACKETS: BracketTable[] = [
  {
    code: 'vn_pit_2024',
    countryCode: VN,
    kind: 'marginal',
    effectiveFrom: EFFECTIVE_FROM,
    rows: [
      { threshold: 0, rate: 0.05 },
      { threshold: 5_000_000, rate: 0.1 },
      { threshold: 10_000_000, rate: 0.15 },
      { threshold: 18_000_000, rate: 0.2 },
      { threshold: 32_000_000, rate: 0.25 },
      { threshold: 52_000_000, rate: 0.3 },
      { threshold: 80_000_000, rate: 0.35 },
    ],
  },
  {
    code: 'vn_pit_2024',
    countryCode: VN,
    kind: 'marginal',
    effectiveFrom: EFFECTIVE_FROM_2026,
    rows: [
      { threshold: 0, rate: 0.05 },
      { threshold: 10_000_000, rate: 0.1 },
      { threshold: 30_000_000, rate: 0.2 },
      { threshold: 60_000_000, rate: 0.3 },
      { threshold: 100_000_000, rate: 0.35 },
    ],
  },
];

// ─── Component formulas ─────────────────────────────────────────────────────
// Helper: nested-if pick of a region's minimum wage. The formula is a tree of
// `if(eq(region_index, N), constant(min_wage_region_<N+1>), …)`. Region V
// would extend this nested if; admin can edit it via the formula editor.

const REGION_MIN_WAGE_FORMULA: FormulaAst = {
  op: 'if',
  cond: {
    op: 'eq',
    args: [
      { op: 'employee_field', name: 'region_index' },
      { op: 'const', value: 0 },
    ],
  },
  then: { op: 'constant', key: 'min_wage_region_1' },
  else: {
    op: 'if',
    cond: {
      op: 'eq',
      args: [
        { op: 'employee_field', name: 'region_index' },
        { op: 'const', value: 1 },
      ],
    },
    then: { op: 'constant', key: 'min_wage_region_2' },
    else: {
      op: 'if',
      cond: {
        op: 'eq',
        args: [
          { op: 'employee_field', name: 'region_index' },
          { op: 'const', value: 2 },
        ],
      },
      then: { op: 'constant', key: 'min_wage_region_3' },
      else: { op: 'constant', key: 'min_wage_region_4' },
    },
  },
};

// BHXH and BHYT are capped at 20× reference salary (national, not regional).
// BHTN is capped at 20× regional minimum wage (the existing `social_cap`).
function insuranceBase(capVar: string): FormulaAst {
  return {
    op: 'min',
    args: [
      { op: 'var', name: 'gross_salary' },
      { op: 'var', name: capVar },
    ],
  };
}

function rateAppliedBhxhBhyt(constantKey: string): FormulaAst {
  return {
    op: 'multiply',
    args: [insuranceBase('bhxh_bhyt_cap'), { op: 'constant', key: constantKey }],
  };
}

function rateAppliedBhtn(constantKey: string): FormulaAst {
  return {
    op: 'multiply',
    args: [insuranceBase('social_cap'), { op: 'constant', key: constantKey }],
  };
}

// taxable_income = max(gross − bhxh_emp − bhyt_emp − bhtn_emp − (personal + deps × dependent), 0)
// Per VN tax law all three insurances reduce taxable income before personal/
// dependent deductions are applied.
const TAXABLE_INCOME_FORMULA: FormulaAst = {
  op: 'max',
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
                {
                  op: 'subtract',
                  args: [
                    { op: 'var', name: 'gross_salary' },
                    { op: 'var', name: 'bhxh_emp' },
                  ],
                },
                { op: 'var', name: 'bhyt_emp' },
              ],
            },
            { op: 'var', name: 'bhtn_emp' },
          ],
        },
        {
          op: 'add',
          args: [
            { op: 'constant', key: 'personal_deduction' },
            {
              op: 'multiply',
              args: [
                { op: 'employee_field', name: 'dependents' },
                { op: 'constant', key: 'dependent_deduction' },
              ],
            },
          ],
        },
      ],
    },
    { op: 'const', value: 0 },
  ],
};

// Net = gross − sum(bhxh_emp, bhyt_emp, bhtn_emp, pit_monthly)
const NET_PAY_FORMULA: FormulaAst = {
  op: 'subtract',
  args: [
    { op: 'var', name: 'gross_salary' },
    {
      op: 'sum',
      args: [
        { op: 'var', name: 'bhxh_emp' },
        { op: 'var', name: 'bhyt_emp' },
        { op: 'var', name: 'bhtn_emp' },
        { op: 'var', name: 'pit_monthly' },
      ],
    },
  ],
};

// Components are seeded with stable codes (admin can edit names/formulas
// later, but `code` is the lookup key).
export const VN_COMPONENTS: Array<Omit<PayrollComponent, 'id'>> = [
  {
    countryCode: VN,
    code: 'gross_salary',
    name: 'Gross salary',
    kind: 'earning',
    displayOrder: 10,
    active: true,
    formula: { op: 'employee_field', name: 'base_salary' },
  },
  {
    countryCode: VN,
    code: 'region_min_wage',
    name: 'Regional minimum wage',
    kind: 'computed',
    displayOrder: 50,
    active: true,
    formula: REGION_MIN_WAGE_FORMULA,
  },
  {
    countryCode: VN,
    code: 'social_cap',
    name: 'BHTN cap (20× regional min wage)',
    kind: 'computed',
    displayOrder: 60,
    active: true,
    formula: {
      op: 'multiply',
      args: [
        { op: 'var', name: 'region_min_wage' },
        { op: 'constant', key: 'social_insurance_cap_multiplier' },
      ],
    },
  },
  {
    countryCode: VN,
    code: 'bhxh_bhyt_cap',
    name: 'BHXH/BHYT cap (20× reference salary)',
    kind: 'computed',
    displayOrder: 65,
    active: true,
    formula: {
      op: 'multiply',
      args: [
        { op: 'constant', key: 'reference_salary' },
        { op: 'constant', key: 'social_insurance_cap_multiplier' },
      ],
    },
  },
  {
    countryCode: VN,
    code: 'bhxh_emp',
    name: 'BHXH (social insurance) — employee',
    kind: 'deduction',
    displayOrder: 100,
    active: true,
    formula: rateAppliedBhxhBhyt('bhxh_emp_rate'),
  },
  {
    countryCode: VN,
    code: 'bhxh_er',
    name: 'BHXH (social insurance) — employer',
    kind: 'employer_cost',
    displayOrder: 110,
    active: true,
    formula: rateAppliedBhxhBhyt('bhxh_er_rate'),
  },
  {
    countryCode: VN,
    code: 'bhyt_emp',
    name: 'BHYT (health insurance) — employee',
    kind: 'deduction',
    displayOrder: 120,
    active: true,
    formula: rateAppliedBhxhBhyt('bhyt_emp_rate'),
  },
  {
    countryCode: VN,
    code: 'bhyt_er',
    name: 'BHYT (health insurance) — employer',
    kind: 'employer_cost',
    displayOrder: 130,
    active: true,
    formula: rateAppliedBhxhBhyt('bhyt_er_rate'),
  },
  {
    countryCode: VN,
    code: 'bhtn_emp',
    name: 'BHTN (unemployment insurance) — employee',
    kind: 'deduction',
    displayOrder: 140,
    active: true,
    formula: rateAppliedBhtn('bhtn_emp_rate'),
  },
  {
    countryCode: VN,
    code: 'bhtn_er',
    name: 'BHTN (unemployment insurance) — employer',
    kind: 'employer_cost',
    displayOrder: 150,
    active: true,
    formula: rateAppliedBhtn('bhtn_er_rate'),
  },
  {
    countryCode: VN,
    code: 'taxable_income',
    name: 'Taxable income',
    kind: 'computed',
    displayOrder: 200,
    active: true,
    formula: TAXABLE_INCOME_FORMULA,
  },
  {
    countryCode: VN,
    code: 'pit_monthly',
    name: 'Personal income tax',
    kind: 'deduction',
    displayOrder: 210,
    active: true,
    formula: {
      op: 'bracket_lookup_marginal',
      value: { op: 'var', name: 'taxable_income' },
      table: 'vn_pit_2024',
    },
  },
  {
    countryCode: VN,
    code: 'net_pay',
    name: 'Net pay',
    kind: 'computed',
    displayOrder: 900,
    active: true,
    formula: NET_PAY_FORMULA,
  },
];

// ─── Seeder ─────────────────────────────────────────────────────────────────
// Idempotent: re-runs upsert constants/brackets/components without dupes.

export async function seedVietnamPayroll(db: ReturnType<typeof drizzle>) {
  // Constants — keyed by (country, key, effective_from); upsert on conflict.
  // Two effective dates: 2024-07-01 baseline + 2026-01-01 overrides for the
  // keys that changed (deductions, regional wages).
  const constantBatches: Array<[Record<string, number>, string]> = [
    [VN_CONSTANTS, EFFECTIVE_FROM],
    [VN_CONSTANTS_2026, EFFECTIVE_FROM_2026],
  ];
  for (const [batch, effectiveFrom] of constantBatches) {
    for (const [key, value] of Object.entries(batch)) {
      await db
        .insert(payrollConstants)
        .values({
          countryCode: VN,
          key,
          value: String(value),
          effectiveFrom,
          note: null,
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
  }
  // Brackets — keyed by (code, effective_from).
  for (const t of VN_BRACKETS) {
    await db
      .insert(taxBrackets)
      .values({
        code: t.code,
        countryCode: t.countryCode,
        kind: t.kind,
        effectiveFrom: t.effectiveFrom,
        rows: t.rows as unknown as object,
      })
      .onConflictDoUpdate({
        target: [taxBrackets.code, taxBrackets.effectiveFrom],
        set: { rows: t.rows as unknown as object, kind: t.kind, countryCode: t.countryCode },
      });
  }
  // Components — keyed by (country, code).
  for (const c of VN_COMPONENTS) {
    await db
      .insert(payrollComponents)
      .values({
        countryCode: c.countryCode,
        code: c.code,
        name: c.name,
        kind: c.kind,
        formula: c.formula as unknown as object,
        displayOrder: c.displayOrder,
        active: c.active,
      })
      .onConflictDoUpdate({
        target: [payrollComponents.countryCode, payrollComponents.code],
        set: {
          name: c.name,
          kind: c.kind,
          formula: c.formula as unknown as object,
          displayOrder: c.displayOrder,
          active: c.active,
          updatedAt: sql`now()`,
        },
      });
  }

  console.log(
    `[seed] vn payroll: ${Object.keys(VN_CONSTANTS).length} constants, ` +
      `${VN_BRACKETS.length} bracket tables, ${VN_COMPONENTS.length} components`,
  );
}
