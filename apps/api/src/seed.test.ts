import { describe, it, expect } from 'vitest';
import { PRD_COST_CENTERS, PRD_CLAIM_CATEGORIES } from '@/seed';

describe('PRD seed data', () => {
  describe('cost centers', () => {
    it('has the 12 PRD cost centers', () => {
      expect(PRD_COST_CENTERS).toHaveLength(12);
    });

    it('includes all required PRD names', () => {
      const required = [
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
      ];
      for (const name of required) {
        expect(PRD_COST_CENTERS).toContain(name);
      }
    });

    it('has no duplicate names', () => {
      const set = new Set(PRD_COST_CENTERS);
      expect(set.size).toBe(PRD_COST_CENTERS.length);
    });
  });

  describe('claim categories', () => {
    it('has the 13 PRD claim categories', () => {
      expect(PRD_CLAIM_CATEGORIES).toHaveLength(13);
    });

    it('preserves legacy codes so existing claims still resolve', () => {
      const codes = PRD_CLAIM_CATEGORIES.map((c) => c.code);
      // These codes existed in the previous hardcoded list and may
      // be referenced by existing reimbursement_claims rows.
      for (const legacy of ['transport', 'accom', 'meal', 'comm', 'other']) {
        expect(codes).toContain(legacy);
      }
    });

    it('migrates legacy "office" code to "office_supply"', () => {
      const codes = PRD_CLAIM_CATEGORIES.map((c) => c.code);
      expect(codes).not.toContain('office');
      expect(codes).toContain('office_supply');
    });

    it('every category has both EN and ID names', () => {
      for (const c of PRD_CLAIM_CATEGORIES) {
        expect(c.nameEn.trim().length).toBeGreaterThan(0);
        expect(c.nameId.trim().length).toBeGreaterThan(0);
      }
    });

    it('every code matches the slug regex (lower_snake, 2-40 chars)', () => {
      const rx = /^[a-z0-9_]{2,40}$/;
      for (const c of PRD_CLAIM_CATEGORIES) {
        expect(c.code).toMatch(rx);
      }
    });

    it('every color matches #RRGGBB hex', () => {
      const rx = /^#[0-9a-f]{6}$/i;
      for (const c of PRD_CLAIM_CATEGORIES) {
        expect(c.color).toMatch(rx);
      }
    });

    it('has no duplicate codes', () => {
      const codes = PRD_CLAIM_CATEGORIES.map((c) => c.code);
      expect(new Set(codes).size).toBe(codes.length);
    });
  });
});
