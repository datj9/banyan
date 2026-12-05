/**
 * Golden-number tests for the Indonesia payroll seed.
 *
 * All expected values are computed against the table data in payroll.id.ts
 * (PMK 168/PMK.03/2023, Lampiran A/B/C). Running these tests does NOT require
 * a database connection — the engine is pure and the test supplies constants /
 * brackets in-memory from the exported seed constants.
 *
 * PTKP → TER table index is derived at runtime by deriveEmployeeIndices() using
 * the ptkp_map_* constants — no hardcoded mapping anywhere in this file.
 */

import { describe, it, expect } from 'vitest';
import { evaluate } from '@/payroll/payroll.engine';
import { deriveEmployeeIndices } from '@/payroll/payroll.context';
import { ID_BRACKETS, ID_COMPONENTS, ID_CONSTANTS } from '@/payroll/seed/payroll.id';

// ─── Test harness ─────────────────────────────────────────────────────────────

interface Employee {
  baseSalary: number;
  ptkpStatus: string;
}

function payslip(employee: Employee): Map<string, number> {
  const constants = new Map(Object.entries(ID_CONSTANTS));
  const ctx = {
    countryCode: 'ID',
    employee: {
      baseSalary: employee.baseSalary,
      dependents: 0,
      ptkpStatus: employee.ptkpStatus,
      regionCode: '',
      ...deriveEmployeeIndices(employee.ptkpStatus, '', constants),
    },
    constants,
    brackets: new Map(ID_BRACKETS.map((b) => [b.code, b])),
  };
  const computed = new Map<string, number>();
  // Components authored in ascending displayOrder — safe to evaluate in order.
  // Lane C's calculator will replace this with proper topo-sort.
  for (const c of [...ID_COMPONENTS].sort((a, b) => a.displayOrder - b.displayOrder)) {
    computed.set(c.code, evaluate(c.formula, ctx, computed));
  }
  return computed;
}

function get(map: Map<string, number>, key: string): number {
  const v = map.get(key);
  if (v === undefined) throw new Error(`component '${key}' not found in payslip`);
  return v;
}

// ─── Case 1: Junior single (TK/0), 8M IDR/month ──────────────────────────────

describe('Case 1 — TK/0, gross 8,000,000', () => {
  const p = payslip({ baseSalary: 8_000_000, ptkpStatus: 'TK/0' });

  it('gross_salary', () => expect(get(p, 'gross_salary')).toBe(8_000_000));

  // BPJS deductions
  // health: min(8M, 12M) × 1% = 80,000
  it('bpjs_health_emp', () => expect(get(p, 'bpjs_health_emp')).toBe(80_000));
  // jht: 8M × 2% = 160,000
  it('bpjs_jht_emp', () => expect(get(p, 'bpjs_jht_emp')).toBe(160_000));
  // jp: min(8M, 9,559,600) × 1% = 80,000  (below cap)
  it('bpjs_jp_emp', () => expect(get(p, 'bpjs_jp_emp')).toBe(80_000));

  // Employer costs (not in net_pay)
  it('bpjs_health_er', () => expect(get(p, 'bpjs_health_er')).toBe(320_000));
  it('bpjs_jht_er', () => expect(get(p, 'bpjs_jht_er')).toBeCloseTo(296_000, 0));
  it('bpjs_jp_er', () => expect(get(p, 'bpjs_jp_er')).toBe(160_000));
  it('bpjs_jkk_er', () => expect(get(p, 'bpjs_jkk_er')).toBeCloseTo(19_200, 0));
  it('bpjs_jkm_er', () => expect(get(p, 'bpjs_jkm_er')).toBe(24_000));

  // PPh 21 — Table A (TK/0 → ptkp_table_index=0).
  // Highest threshold ≤ 8M in Table A = 7,500,000 → rate 0.015.
  // 8M × 1.5% = 120,000.
  it('pph21_monthly', () => expect(get(p, 'pph21_monthly')).toBe(120_000));

  // net = 8M − 80k − 160k − 80k − 120k = 7,560,000
  it('net_pay', () => expect(get(p, 'net_pay')).toBe(7_560_000));
});

// ─── Case 2: Manager K/2, 25M IDR/month ──────────────────────────────────────

describe('Case 2 — K/2, gross 25,000,000', () => {
  const p = payslip({ baseSalary: 25_000_000, ptkpStatus: 'K/2' });

  it('gross_salary', () => expect(get(p, 'gross_salary')).toBe(25_000_000));

  // health: min(25M, 12M) × 1% = 120,000
  it('bpjs_health_emp', () => expect(get(p, 'bpjs_health_emp')).toBe(120_000));
  // jht: 25M × 2% = 500,000
  it('bpjs_jht_emp', () => expect(get(p, 'bpjs_jht_emp')).toBe(500_000));
  // jp: min(25M, 9,559,600) × 1% = 95,596
  it('bpjs_jp_emp', () => expect(get(p, 'bpjs_jp_emp')).toBe(95_596));

  // Employer costs
  it('bpjs_health_er', () => expect(get(p, 'bpjs_health_er')).toBe(480_000));
  it('bpjs_jht_er', () => expect(get(p, 'bpjs_jht_er')).toBeCloseTo(925_000, 0));
  it('bpjs_jp_er', () => expect(get(p, 'bpjs_jp_er')).toBeCloseTo(191_192, 0));
  it('bpjs_jkk_er', () => expect(get(p, 'bpjs_jkk_er')).toBeCloseTo(60_000, 0));
  it('bpjs_jkm_er', () => expect(get(p, 'bpjs_jkm_er')).toBe(75_000));

  // PPh 21 — Table B (K/2 → ptkp_table_index=1).
  // Highest threshold ≤ 25M in Table B = 21,850,000 → rate 0.06.
  // 25M × 6% = 1,500,000.
  it('pph21_monthly', () => expect(get(p, 'pph21_monthly')).toBe(1_500_000));

  // net = 25M − 120k − 500k − 95,596 − 1,500k = 22,784,404
  it('net_pay', () => expect(get(p, 'net_pay')).toBe(22_784_404));
});

// ─── Case 3: Senior single (TK/0), 50M IDR/month ─────────────────────────────

describe('Case 3 — TK/0, gross 50,000,000', () => {
  const p = payslip({ baseSalary: 50_000_000, ptkpStatus: 'TK/0' });

  it('gross_salary', () => expect(get(p, 'gross_salary')).toBe(50_000_000));
  it('bpjs_health_emp', () => expect(get(p, 'bpjs_health_emp')).toBe(120_000));
  it('bpjs_jht_emp', () => expect(get(p, 'bpjs_jht_emp')).toBe(1_000_000));
  it('bpjs_jp_emp', () => expect(get(p, 'bpjs_jp_emp')).toBe(95_596));

  // PPh 21 — Table A. Highest threshold ≤ 50M = 47,800,000 → rate 0.18.
  // 50M × 18% = 9,000,000.
  it('pph21_monthly', () => expect(get(p, 'pph21_monthly')).toBe(9_000_000));

  // net = 50M − 120k − 1,000k − 95,596 − 9,000k = 39,784,404
  it('net_pay', () => expect(get(p, 'net_pay')).toBe(39_784_404));
});

// ─── Case 4: C-level (TK/0), 200M IDR/month ──────────────────────────────────

describe('Case 4 — TK/0, gross 200,000,000', () => {
  const p = payslip({ baseSalary: 200_000_000, ptkpStatus: 'TK/0' });

  it('gross_salary', () => expect(get(p, 'gross_salary')).toBe(200_000_000));
  it('bpjs_health_emp', () => expect(get(p, 'bpjs_health_emp')).toBe(120_000));
  it('bpjs_jht_emp', () => expect(get(p, 'bpjs_jht_emp')).toBe(4_000_000));
  it('bpjs_jp_emp', () => expect(get(p, 'bpjs_jp_emp')).toBe(95_596));

  // PPh 21 — Table A. Highest threshold ≤ 200M = 157,000,000 → rate 0.27.
  // 200M × 27% = 54,000,000.
  it('pph21_monthly', () => expect(get(p, 'pph21_monthly')).toBe(54_000_000));

  // net = 200M − 120k − 4,000k − 95,596 − 54,000k = 141,784,404
  it('net_pay', () => expect(get(p, 'net_pay')).toBe(141_784_404));
});

// ─── Case 5: Edge — salary exactly at first TER threshold (TK/0, 5.4M) ───────

describe('Case 5 — TK/0, gross 5,400,000 (exact first non-zero threshold)', () => {
  const p = payslip({ baseSalary: 5_400_000, ptkpStatus: 'TK/0' });

  it('gross_salary', () => expect(get(p, 'gross_salary')).toBe(5_400_000));
  // health: min(5.4M, 12M) × 1% = 54,000
  it('bpjs_health_emp', () => expect(get(p, 'bpjs_health_emp')).toBe(54_000));
  // jht: 5.4M × 2% = 108,000
  it('bpjs_jht_emp', () => expect(get(p, 'bpjs_jht_emp')).toBe(108_000));
  // jp: min(5.4M, 9,559,600) × 1% = 54,000  (below cap)
  it('bpjs_jp_emp', () => expect(get(p, 'bpjs_jp_emp')).toBe(54_000));

  // PPh 21 — Table A. Threshold exactly 5,400,000 → rate 0.0025.
  // 5.4M × 0.25% = 13,500.
  it('pph21_monthly', () => expect(get(p, 'pph21_monthly')).toBe(13_500));

  // net = 5.4M − 54k − 108k − 54k − 13.5k = 5,170,500
  it('net_pay', () => expect(get(p, 'net_pay')).toBe(5_170_500));
});

// ─── Case 6: Edge — salary below TER minimum (TK/0, 4M) ─────────────────────

describe('Case 6 — TK/0, gross 4,000,000 (below first non-zero TER threshold)', () => {
  const p = payslip({ baseSalary: 4_000_000, ptkpStatus: 'TK/0' });

  it('gross_salary', () => expect(get(p, 'gross_salary')).toBe(4_000_000));
  it('bpjs_health_emp', () => expect(get(p, 'bpjs_health_emp')).toBe(40_000));
  it('bpjs_jht_emp', () => expect(get(p, 'bpjs_jht_emp')).toBe(80_000));
  it('bpjs_jp_emp', () => expect(get(p, 'bpjs_jp_emp')).toBe(40_000));

  // PPh 21 — Table A. Highest threshold ≤ 4M = 0 → rate 0. pph21 = 0.
  it('pph21_monthly', () => expect(get(p, 'pph21_monthly')).toBe(0));

  // net = 4M − 40k − 80k − 40k − 0 = 3,840,000
  it('net_pay', () => expect(get(p, 'net_pay')).toBe(3_840_000));
});

// ─── Case 7: K/3, 30M IDR/month (Table B) ────────────────────────────────────

describe('Case 7 — K/3, gross 30,000,000 (Table B)', () => {
  const p = payslip({ baseSalary: 30_000_000, ptkpStatus: 'K/3' });

  it('gross_salary', () => expect(get(p, 'gross_salary')).toBe(30_000_000));
  it('bpjs_health_emp', () => expect(get(p, 'bpjs_health_emp')).toBe(120_000));
  it('bpjs_jht_emp', () => expect(get(p, 'bpjs_jht_emp')).toBe(600_000));
  it('bpjs_jp_emp', () => expect(get(p, 'bpjs_jp_emp')).toBe(95_596));

  // PPh 21 — Table B (K/3 → ptkp_table_index=1).
  // Highest threshold ≤ 30M in Table B = 29,350,000 → rate 0.09.
  // 30M × 9% = 2,700,000.
  it('pph21_monthly', () => expect(get(p, 'pph21_monthly')).toBe(2_700_000));

  // net = 30M − 120k − 600k − 95,596 − 2,700k = 26,484,404
  it('net_pay', () => expect(get(p, 'net_pay')).toBe(26_484_404));
});

// ─── Case 8: TK/0, 100M IDR/month (Table A, high bracket) ───────────────────

describe('Case 8 — TK/0, gross 100,000,000 (Table A, high bracket)', () => {
  const p = payslip({ baseSalary: 100_000_000, ptkpStatus: 'TK/0' });

  it('gross_salary', () => expect(get(p, 'gross_salary')).toBe(100_000_000));
  it('bpjs_health_emp', () => expect(get(p, 'bpjs_health_emp')).toBe(120_000));
  it('bpjs_jht_emp', () => expect(get(p, 'bpjs_jht_emp')).toBe(2_000_000));
  it('bpjs_jp_emp', () => expect(get(p, 'bpjs_jp_emp')).toBe(95_596));

  // PPh 21 — Table A. Highest threshold ≤ 100M = 89,000,000 → rate 0.24.
  // 100M × 24% = 24,000,000.
  it('pph21_monthly', () => expect(get(p, 'pph21_monthly')).toBe(24_000_000));

  // net = 100M − 120k − 2,000k − 95,596 − 24,000k = 73,784,404
  it('net_pay', () => expect(get(p, 'net_pay')).toBe(73_784_404));
});

// ─── Case 9: K/1, 15M IDR/month (Table A) ────────────────────────────────────

describe('Case 9 — K/1, gross 15,000,000 (Table A)', () => {
  const p = payslip({ baseSalary: 15_000_000, ptkpStatus: 'K/1' });

  it('gross_salary', () => expect(get(p, 'gross_salary')).toBe(15_000_000));
  it('bpjs_health_emp', () => expect(get(p, 'bpjs_health_emp')).toBe(120_000));
  it('bpjs_jht_emp', () => expect(get(p, 'bpjs_jht_emp')).toBe(300_000));
  it('bpjs_jp_emp', () => expect(get(p, 'bpjs_jp_emp')).toBe(95_596));

  // PPh 21 — Table A (K/1 → ptkp_table_index=0).
  // Highest threshold ≤ 15M = 13,750,000 → rate 0.06.
  // 15M × 6% = 900,000.
  it('pph21_monthly', () => expect(get(p, 'pph21_monthly')).toBe(900_000));

  // net = 15M − 120k − 300k − 95,596 − 900k = 13,584,404
  it('net_pay', () => expect(get(p, 'net_pay')).toBe(13_584_404));
});

// ─── Case 10: K/4, 50M IDR/month (Table C) ───────────────────────────────────

describe('Case 10 — K/4, gross 50,000,000 (Table C)', () => {
  const p = payslip({ baseSalary: 50_000_000, ptkpStatus: 'K/4' });

  it('gross_salary', () => expect(get(p, 'gross_salary')).toBe(50_000_000));
  it('bpjs_health_emp', () => expect(get(p, 'bpjs_health_emp')).toBe(120_000));
  it('bpjs_jht_emp', () => expect(get(p, 'bpjs_jht_emp')).toBe(1_000_000));
  it('bpjs_jp_emp', () => expect(get(p, 'bpjs_jp_emp')).toBe(95_596));

  // PPh 21 — Table C (K/4 → ptkp_table_index=2).
  // Highest threshold ≤ 50M in Table C = 47,400,000 → rate 0.15.
  // 50M × 15% = 7,500,000.
  it('pph21_monthly', () => expect(get(p, 'pph21_monthly')).toBe(7_500_000));

  // net = 50M − 120k − 1,000k − 95,596 − 7,500k = 41,284,404
  it('net_pay', () => expect(get(p, 'net_pay')).toBe(41_284_404));
});

// ─── Mapping sanity: verify deriveEmployeeIndices selects correct tables ──────

describe('ptkp_table_index mapping (no hardcoded helper)', () => {
  const constants = new Map(Object.entries(ID_CONSTANTS));

  it('TK/0 → index 0 (Table A)', () => {
    const { ptkpTableIndex } = deriveEmployeeIndices('TK/0', '', constants);
    expect(ptkpTableIndex).toBe(0);
  });

  it('K/0 → index 0 (Table A)', () => {
    const { ptkpTableIndex } = deriveEmployeeIndices('K/0', '', constants);
    expect(ptkpTableIndex).toBe(0);
  });

  it('K/1 → index 0 (Table A)', () => {
    const { ptkpTableIndex } = deriveEmployeeIndices('K/1', '', constants);
    expect(ptkpTableIndex).toBe(0);
  });

  it('TK/2 → index 1 (Table B)', () => {
    const { ptkpTableIndex } = deriveEmployeeIndices('TK/2', '', constants);
    expect(ptkpTableIndex).toBe(1);
  });

  it('K/2 → index 1 (Table B)', () => {
    const { ptkpTableIndex } = deriveEmployeeIndices('K/2', '', constants);
    expect(ptkpTableIndex).toBe(1);
  });

  it('K/3 → index 1 (Table B)', () => {
    const { ptkpTableIndex } = deriveEmployeeIndices('K/3', '', constants);
    expect(ptkpTableIndex).toBe(1);
  });

  it('K/4 → index 2 (Table C)', () => {
    const { ptkpTableIndex } = deriveEmployeeIndices('K/4', '', constants);
    expect(ptkpTableIndex).toBe(2);
  });

  it('regionIndex is always 0 for ID (no region mapping)', () => {
    const { regionIndex } = deriveEmployeeIndices('TK/0', '', constants);
    expect(regionIndex).toBe(0);
  });
});
