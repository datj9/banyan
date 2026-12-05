// Golden-number tests for the Vietnam payroll seed. Each case asserts the
// exact computed value for every component on a synthetic employee.
//
// Run: cd apps/api && npx vitest run src/payroll/seed/payroll.vn

import { describe, it, expect } from 'vitest';
import { evaluate } from '@/payroll/payroll.engine';
import { deriveEmployeeIndices } from '@/payroll/payroll.context';
import type { PayrollContext, BracketTable } from '@/payroll/payroll.types';
import {
  VN_CONSTANTS,
  VN_CONSTANTS_2026,
  VN_BRACKETS,
  VN_COMPONENTS,
} from '@/payroll/seed/payroll.vn';

interface SyntheticEmployee {
  baseSalary: number;
  dependents: number;
  regionCode: 'I' | 'II' | 'III' | 'IV';
}

function bracketByEffective(code: string, effectiveFrom: string): BracketTable {
  const t = VN_BRACKETS.find((b) => b.code === code && b.effectiveFrom === effectiveFrom);
  if (!t) throw new Error(`bracket ${code}@${effectiveFrom} missing`);
  return t;
}

function calculateAt(emp: SyntheticEmployee, era: '2024' | '2026'): Map<string, number> {
  const baseConstants = era === '2026' ? { ...VN_CONSTANTS, ...VN_CONSTANTS_2026 } : VN_CONSTANTS;
  const constants = new Map(Object.entries(baseConstants));
  const bracketEffective = era === '2026' ? '2026-01-01' : '2024-07-01';
  const brackets = new Map([['vn_pit_2024', bracketByEffective('vn_pit_2024', bracketEffective)]]);
  const indices = deriveEmployeeIndices('', emp.regionCode, constants);
  const ctx: PayrollContext = {
    countryCode: 'VN',
    employee: {
      baseSalary: emp.baseSalary,
      dependents: emp.dependents,
      ptkpStatus: '',
      regionCode: emp.regionCode,
      ptkpTableIndex: indices.ptkpTableIndex,
      regionIndex: indices.regionIndex,
    },
    constants,
    brackets,
  };
  // The seed authors components in display_order = evaluation order, so a
  // simple sort suffices for tests.
  const computed = new Map<string, number>();
  for (const c of [...VN_COMPONENTS].sort((a, b) => a.displayOrder - b.displayOrder)) {
    computed.set(c.code, evaluate(c.formula, ctx, computed));
  }
  return computed;
}

// ─── 2024 baseline (7-bracket PIT, 11M personal, 4.4M dependent) ────────────
// Caps: BHXH/BHYT = 20× reference salary (46.8M); BHTN = 20× region min wage.
// Taxable subtracts BHXH + BHYT + BHTN before applying personal/dep deductions.

describe('VN payroll 2024: golden numbers', () => {
  it('Case 1 — Junior single, 0 deps, Region I, 15M (under all caps)', () => {
    // bhxh 1.2M, bhyt 225k, bhtn 150k
    // taxable = 15M − 1.2M − 225k − 150k − 11M = 2,425,000
    // pit (5%) = 121,250; net = 15M − 1.575M − 121,250 = 13,303,750
    const r = calculateAt({ baseSalary: 15_000_000, dependents: 0, regionCode: 'I' }, '2024');
    expect(r.get('region_min_wage')).toBe(4_960_000);
    expect(r.get('social_cap')).toBe(99_200_000);
    expect(r.get('bhxh_bhyt_cap')).toBe(46_800_000);
    expect(r.get('bhxh_emp')).toBe(1_200_000);
    expect(r.get('bhyt_emp')).toBe(225_000);
    expect(r.get('bhtn_emp')).toBe(150_000);
    expect(r.get('taxable_income')).toBe(2_425_000);
    expect(r.get('pit_monthly')).toBeCloseTo(121_250, 6);
    expect(r.get('net_pay')).toBeCloseTo(13_303_750, 6);
  });

  it('Case 2 — Manager + 2 deps, Region I, 40M', () => {
    // bhxh 3.2M, bhyt 600k, bhtn 400k
    // taxable = 40M − 3.2M − 600k − 400k − 11M − 8.8M = 16,000,000
    // pit (7-band): 5M×5% + 5M×10% + 6M×15% = 250k+500k+900k = 1,650,000
    // net = 40M − 4.2M − 1.65M = 34,150,000
    const r = calculateAt({ baseSalary: 40_000_000, dependents: 2, regionCode: 'I' }, '2024');
    expect(r.get('bhxh_emp')).toBe(3_200_000);
    expect(r.get('bhyt_emp')).toBe(600_000);
    expect(r.get('bhtn_emp')).toBe(400_000);
    expect(r.get('taxable_income')).toBe(16_000_000);
    expect(r.get('pit_monthly')).toBeCloseTo(1_650_000, 6);
    expect(r.get('net_pay')).toBeCloseTo(34_150_000, 6);
  });

  it('Case 3 — Senior, 0 deps, Region I, 80M (BHXH/BHYT cap binds at 46.8M)', () => {
    // bhxh = 46.8M × 8% = 3,744,000; bhyt = 702,000
    // bhtn cap 99.2M, gross 80M < cap → bhtn = 800,000
    // taxable = 80M − 3.744M − 702k − 800k − 11M = 63,754,000
    // pit (7-band): 250k+500k+1.2M+2.8M+5M+11.754M×30%
    //             = 9.75M + 3,526,200 = 13,276,200
    // net = 80M − 5.246M − 13.2762M = 61,477,800
    const r = calculateAt({ baseSalary: 80_000_000, dependents: 0, regionCode: 'I' }, '2024');
    expect(r.get('bhxh_emp')).toBeCloseTo(3_744_000, 6);
    expect(r.get('bhyt_emp')).toBeCloseTo(702_000, 6);
    expect(r.get('bhtn_emp')).toBe(800_000);
    expect(r.get('taxable_income')).toBeCloseTo(63_754_000, 6);
    expect(r.get('pit_monthly')).toBeCloseTo(13_276_200, 6);
    expect(r.get('net_pay')).toBeCloseTo(61_477_800, 6);
  });

  it('Case 4 — Insurance cap binding: Region I, 200M, 0 deps', () => {
    // bhxh 3.744M, bhyt 702k, bhtn = 99.2M × 1% = 992k
    // taxable = 200M − 3.744M − 702k − 992k − 11M = 183,562,000
    // pit (7-band): all brackets used
    //   250k + 500k + 1.2M + 2.8M + 5M + 8.4M + (183.562 − 80)M × 35%
    //   = 18.15M + 36,246,700 = 54,396,700
    // net = 200M − 5.438M − 54.3967M = 140,165,300
    const r = calculateAt({ baseSalary: 200_000_000, dependents: 0, regionCode: 'I' }, '2024');
    expect(r.get('bhxh_emp')).toBeCloseTo(3_744_000, 6);
    expect(r.get('bhyt_emp')).toBeCloseTo(702_000, 6);
    expect(r.get('bhtn_emp')).toBeCloseTo(992_000, 6);
    expect(r.get('taxable_income')).toBeCloseTo(183_562_000, 6);
    expect(r.get('pit_monthly')).toBeCloseTo(54_396_700, 6);
    expect(r.get('net_pay')).toBeCloseTo(140_165_300, 6);
  });

  it('Case 5 — Region IV, 8M, 1 dep — taxable clamped to 0', () => {
    // bhxh 640k, bhyt 120k, bhtn 80k
    // taxable_raw = 8M − 640k − 120k − 80k − 11M − 4.4M = -8,240,000 → 0
    // net = 8M − 840k − 0 = 7,160,000
    const r = calculateAt({ baseSalary: 8_000_000, dependents: 1, regionCode: 'IV' }, '2024');
    expect(r.get('region_min_wage')).toBe(3_450_000);
    expect(r.get('social_cap')).toBe(69_000_000);
    expect(r.get('taxable_income')).toBe(0);
    expect(r.get('pit_monthly')).toBe(0);
    expect(r.get('net_pay')).toBe(7_160_000);
  });
});

// ─── 2026 (5-bracket PIT, 15.5M personal, 6.2M dependent, Decree 293 wages) ─
// These cases match the topcv-validated table generated for Region IV, 0 deps.

describe('VN payroll 2026: golden numbers (Region IV, 0 deps)', () => {
  const region = 'IV' as const;

  it('Case 2026-1 — 10M (under personal deduction → PIT 0)', () => {
    const r = calculateAt({ baseSalary: 10_000_000, dependents: 0, regionCode: region }, '2026');
    expect(r.get('region_min_wage')).toBe(3_700_000);
    expect(r.get('social_cap')).toBe(74_000_000);
    expect(r.get('bhxh_bhyt_cap')).toBe(46_800_000);
    expect(r.get('bhxh_emp')).toBe(800_000);
    expect(r.get('bhyt_emp')).toBe(150_000);
    expect(r.get('bhtn_emp')).toBe(100_000);
    expect(r.get('taxable_income')).toBe(0);
    expect(r.get('pit_monthly')).toBe(0);
    expect(r.get('net_pay')).toBe(8_950_000);
  });

  it('Case 2026-2 — 30M', () => {
    const r = calculateAt({ baseSalary: 30_000_000, dependents: 0, regionCode: region }, '2026');
    expect(r.get('bhxh_emp')).toBe(2_400_000);
    expect(r.get('bhyt_emp')).toBe(450_000);
    expect(r.get('bhtn_emp')).toBe(300_000);
    expect(r.get('taxable_income')).toBe(11_350_000);
    expect(r.get('pit_monthly')).toBeCloseTo(635_000, 6);
    expect(r.get('net_pay')).toBeCloseTo(26_215_000, 6);
  });

  it('Case 2026-3 — 50M (BHXH/BHYT cap binds at 46.8M)', () => {
    const r = calculateAt({ baseSalary: 50_000_000, dependents: 0, regionCode: region }, '2026');
    expect(r.get('bhxh_emp')).toBeCloseTo(3_744_000, 6);
    expect(r.get('bhyt_emp')).toBeCloseTo(702_000, 6);
    expect(r.get('bhtn_emp')).toBe(500_000);
    expect(r.get('taxable_income')).toBeCloseTo(29_554_000, 6);
    expect(r.get('pit_monthly')).toBeCloseTo(2_455_400, 6);
    expect(r.get('net_pay')).toBeCloseTo(42_598_600, 6);
  });

  it('Case 2026-4 — 80M (BHTN cap binds at 74M for Region IV)', () => {
    const r = calculateAt({ baseSalary: 80_000_000, dependents: 0, regionCode: region }, '2026');
    expect(r.get('bhxh_emp')).toBeCloseTo(3_744_000, 6);
    expect(r.get('bhyt_emp')).toBeCloseTo(702_000, 6);
    expect(r.get('bhtn_emp')).toBeCloseTo(740_000, 6);
    expect(r.get('taxable_income')).toBeCloseTo(59_314_000, 6);
    expect(r.get('pit_monthly')).toBeCloseTo(8_362_800, 6);
    expect(r.get('net_pay')).toBeCloseTo(66_451_200, 6);
  });

  it('Case 2026-5 — 120M (top brackets engaged)', () => {
    const r = calculateAt({ baseSalary: 120_000_000, dependents: 0, regionCode: region }, '2026');
    expect(r.get('taxable_income')).toBeCloseTo(99_314_000, 6);
    expect(r.get('pit_monthly')).toBeCloseTo(20_294_200, 6);
    expect(r.get('net_pay')).toBeCloseTo(94_519_800, 6);
  });

  it('Case 2026-6 — 30M with 1 dep (extra 6.2M deduction)', () => {
    const r = calculateAt({ baseSalary: 30_000_000, dependents: 1, regionCode: region }, '2026');
    expect(r.get('taxable_income')).toBe(5_150_000);
    expect(r.get('pit_monthly')).toBeCloseTo(257_500, 6);
    expect(r.get('net_pay')).toBeCloseTo(26_592_500, 6);
  });
});

// ─── 2026 Region I / II / III (BHTN cap varies by region; BHXH/BHYT cap is national) ──
//
// BHTN caps in 2026 (= 20 × regional min wage):
//   Region I   = 20 × 5.31M = 106.2M
//   Region II  = 20 × 4.73M =  94.6M
//   Region III = 20 × 4.14M =  82.8M
//   Region IV  = 20 × 3.70M =  74.0M
// BHXH/BHYT cap is always 46.8M (national reference salary × 20).

describe('VN payroll 2026: Region I (BHTN cap 106.2M)', () => {
  const region = 'I' as const;

  it('30M, 0 deps — under all caps (same as other regions)', () => {
    const r = calculateAt({ baseSalary: 30_000_000, dependents: 0, regionCode: region }, '2026');
    expect(r.get('region_min_wage')).toBe(5_310_000);
    expect(r.get('social_cap')).toBe(106_200_000);
    expect(r.get('bhtn_emp')).toBe(300_000);
    expect(r.get('net_pay')).toBeCloseTo(26_215_000, 6);
  });

  it('100M, 0 deps — BHTN under cap (Reg I cap 106.2M binds higher)', () => {
    // bhxh 3.744M, bhyt 702k, bhtn = 100M × 1% = 1,000,000
    // taxable = 100M − 3.744M − 702k − 1M − 15.5M = 79,054,000
    // pit (5-band 2026): 500k + 2M + 6M + 19.054M × 30% = 14,216,200
    // net = 100M − 5.446M − 14.2162M = 80,337,800
    const r = calculateAt({ baseSalary: 100_000_000, dependents: 0, regionCode: region }, '2026');
    expect(r.get('bhxh_emp')).toBeCloseTo(3_744_000, 6);
    expect(r.get('bhyt_emp')).toBeCloseTo(702_000, 6);
    expect(r.get('bhtn_emp')).toBe(1_000_000);
    expect(r.get('taxable_income')).toBeCloseTo(79_054_000, 6);
    expect(r.get('pit_monthly')).toBeCloseTo(14_216_200, 6);
    expect(r.get('net_pay')).toBeCloseTo(80_337_800, 6);
  });

  it('120M, 0 deps — BHTN cap binds at 106.2M', () => {
    // bhtn capped: 106.2M × 1% = 1,062,000
    // taxable = 120M − 3.744M − 702k − 1.062M − 15.5M = 98,992,000
    // pit: 500k + 2M + 6M + 38.992M × 30% = 20,197,600
    // net = 120M − 5.508M − 20.1976M = 94,294,400
    const r = calculateAt({ baseSalary: 120_000_000, dependents: 0, regionCode: region }, '2026');
    expect(r.get('bhtn_emp')).toBeCloseTo(1_062_000, 6);
    expect(r.get('taxable_income')).toBeCloseTo(98_992_000, 6);
    expect(r.get('pit_monthly')).toBeCloseTo(20_197_600, 6);
    expect(r.get('net_pay')).toBeCloseTo(94_294_400, 6);
  });
});

describe('VN payroll 2026: Region II (BHTN cap 94.6M)', () => {
  const region = 'II' as const;

  it('80M, 0 deps — BHTN under cap', () => {
    const r = calculateAt({ baseSalary: 80_000_000, dependents: 0, regionCode: region }, '2026');
    expect(r.get('region_min_wage')).toBe(4_730_000);
    expect(r.get('social_cap')).toBe(94_600_000);
    expect(r.get('bhtn_emp')).toBe(800_000);
    // bhxh 3.744M, bhyt 702k, bhtn 800k
    // taxable = 80M − 3.744M − 702k − 800k − 15.5M = 59,254,000
    // pit: 500k + 2M + 29.254M × 20% = 8,350,800
    // net = 80M − 5.246M − 8.3508M = 66,403,200
    expect(r.get('taxable_income')).toBeCloseTo(59_254_000, 6);
    expect(r.get('pit_monthly')).toBeCloseTo(8_350_800, 6);
    expect(r.get('net_pay')).toBeCloseTo(66_403_200, 6);
  });

  it('100M, 0 deps — BHTN cap binds at 94.6M', () => {
    // bhtn capped: 94.6M × 1% = 946,000
    // taxable = 100M − 3.744M − 702k − 946k − 15.5M = 79,108,000
    // pit: 500k + 2M + 6M + 19.108M × 30% = 14,232,400
    // net = 100M − 5.392M − 14.2324M = 80,375,600
    const r = calculateAt({ baseSalary: 100_000_000, dependents: 0, regionCode: region }, '2026');
    expect(r.get('bhtn_emp')).toBeCloseTo(946_000, 6);
    expect(r.get('taxable_income')).toBeCloseTo(79_108_000, 6);
    expect(r.get('pit_monthly')).toBeCloseTo(14_232_400, 6);
    expect(r.get('net_pay')).toBeCloseTo(80_375_600, 6);
  });
});

describe('VN payroll 2026: Region III (BHTN cap 82.8M)', () => {
  const region = 'III' as const;

  it('80M, 0 deps — BHTN under cap (uses gross 80M, not 82.8M)', () => {
    const r = calculateAt({ baseSalary: 80_000_000, dependents: 0, regionCode: region }, '2026');
    expect(r.get('region_min_wage')).toBe(4_140_000);
    expect(r.get('social_cap')).toBe(82_800_000);
    expect(r.get('bhtn_emp')).toBe(800_000);
    expect(r.get('taxable_income')).toBeCloseTo(59_254_000, 6);
    expect(r.get('net_pay')).toBeCloseTo(66_403_200, 6);
  });

  it('100M, 0 deps — BHTN cap binds at 82.8M', () => {
    // bhtn capped: 82.8M × 1% = 828,000
    // taxable = 100M − 3.744M − 702k − 828k − 15.5M = 79,226,000
    // pit: 500k + 2M + 6M + 19.226M × 30% = 14,267,800
    // net = 100M − 5.274M − 14.2678M = 80,458,200
    const r = calculateAt({ baseSalary: 100_000_000, dependents: 0, regionCode: region }, '2026');
    expect(r.get('bhtn_emp')).toBeCloseTo(828_000, 6);
    expect(r.get('taxable_income')).toBeCloseTo(79_226_000, 6);
    expect(r.get('pit_monthly')).toBeCloseTo(14_267_800, 6);
    expect(r.get('net_pay')).toBeCloseTo(80_458_200, 6);
  });

  it('120M, 0 deps — BHTN cap binds at 82.8M', () => {
    // bhtn capped: 828,000
    // taxable = 120M − 3.744M − 702k − 828k − 15.5M = 99,226,000
    // pit: 500k + 2M + 6M + 39.226M × 30% = 20,267,800
    // net = 120M − 5.274M − 20.2678M = 94,458,200
    const r = calculateAt({ baseSalary: 120_000_000, dependents: 0, regionCode: region }, '2026');
    expect(r.get('bhtn_emp')).toBeCloseTo(828_000, 6);
    expect(r.get('taxable_income')).toBeCloseTo(99_226_000, 6);
    expect(r.get('pit_monthly')).toBeCloseTo(20_267_800, 6);
    expect(r.get('net_pay')).toBeCloseTo(94_458_200, 6);
  });
});

describe('VN payroll 2026: cross-region invariants', () => {
  it('all four regions produce identical net pay at 30M (well under all caps)', () => {
    const regions: Array<'I' | 'II' | 'III' | 'IV'> = ['I', 'II', 'III', 'IV'];
    const nets = regions.map((r) =>
      calculateAt({ baseSalary: 30_000_000, dependents: 0, regionCode: r }, '2026').get('net_pay'),
    );
    for (const n of nets) expect(n).toBeCloseTo(26_215_000, 6);
  });

  it('BHXH/BHYT amounts are region-invariant (national cap)', () => {
    const regions: Array<'I' | 'II' | 'III' | 'IV'> = ['I', 'II', 'III', 'IV'];
    for (const r of regions) {
      const m = calculateAt({ baseSalary: 200_000_000, dependents: 0, regionCode: r }, '2026');
      expect(m.get('bhxh_emp')).toBeCloseTo(3_744_000, 6);
      expect(m.get('bhyt_emp')).toBeCloseTo(702_000, 6);
    }
  });
});

// ─── Seed data integrity ────────────────────────────────────────────────────

describe('VN seed data integrity', () => {
  it('all VN_CONSTANTS values are finite numbers', () => {
    for (const [k, v] of Object.entries(VN_CONSTANTS)) {
      expect(Number.isFinite(v), `${k} must be finite`).toBe(true);
    }
    for (const [k, v] of Object.entries(VN_CONSTANTS_2026)) {
      expect(Number.isFinite(v), `${k} must be finite`).toBe(true);
    }
  });

  it('region_map_* covers all four VN regions and maps to 0..3', () => {
    expect(VN_CONSTANTS.region_map_i).toBe(0);
    expect(VN_CONSTANTS.region_map_ii).toBe(1);
    expect(VN_CONSTANTS.region_map_iii).toBe(2);
    expect(VN_CONSTANTS.region_map_iv).toBe(3);
  });

  it('vn_pit_2024 has both 2024 (7-bracket) and 2026 (5-bracket) tables', () => {
    const t2024 = bracketByEffective('vn_pit_2024', '2024-07-01');
    expect(t2024.rows).toHaveLength(7);
    expect(t2024.rows[t2024.rows.length - 1]!.rate).toBeCloseTo(0.35);

    const t2026 = bracketByEffective('vn_pit_2024', '2026-01-01');
    expect(t2026.rows).toHaveLength(5);
    expect(t2026.rows[t2026.rows.length - 1]!.rate).toBeCloseTo(0.35);
    for (let i = 1; i < t2026.rows.length; i++) {
      expect(t2026.rows[i]!.threshold).toBeGreaterThan(t2026.rows[i - 1]!.threshold);
    }
  });

  it('component codes are unique within VN', () => {
    const codes = VN_COMPONENTS.map((c) => c.code);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('every component has a defined kind in the allowed set', () => {
    const allowed = new Set(['earning', 'deduction', 'employer_cost', 'computed']);
    for (const c of VN_COMPONENTS) expect(allowed.has(c.kind)).toBe(true);
  });
});
