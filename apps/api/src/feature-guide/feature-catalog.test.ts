/**
 * Coherence test for the feature-guide catalog.
 *
 * The catalog uses route keys (e.g. "reimbursement.new") to scope features by
 * permission. Every key in FEATURE_CATALOG must exist in CATALOG_KEYS,
 * otherwise the scoping filter in FeatureGuideService would silently drop
 * entries — a feature would be defined in code but invisible to every user.
 */

import { describe, it, expect } from 'vitest';
import { CATALOG_KEYS } from '@/permissions/permissions.service';
import { FEATURE_CATALOG } from '@/feature-guide/feature-catalog';

describe('FEATURE_CATALOG', () => {
  it('every catalog key is a known permission route', () => {
    const unknownKeys: string[] = [];
    for (const key of Object.keys(FEATURE_CATALOG)) {
      if (!CATALOG_KEYS.has(key)) unknownKeys.push(key);
    }
    expect(unknownKeys).toEqual([]);
  });

  it('every permission route key has a catalog entry', () => {
    const missingKeys: string[] = [];
    for (const key of CATALOG_KEYS) {
      if (!(key in FEATURE_CATALOG)) missingKeys.push(key);
    }
    expect(missingKeys).toEqual([]);
  });

  it('every entry has a title, a summary, and at least one howTo step', () => {
    for (const [key, entry] of Object.entries(FEATURE_CATALOG)) {
      expect(entry.title, `entry "${key}" missing title`).toBeTruthy();
      expect(entry.summary, `entry "${key}" missing summary`).toBeTruthy();
      expect(entry.howTo.length, `entry "${key}" has no howTo steps`).toBeGreaterThan(0);
    }
  });

  it('howTo steps are non-empty strings', () => {
    for (const [key, entry] of Object.entries(FEATURE_CATALOG)) {
      for (const step of entry.howTo) {
        expect(step.trim().length, `entry "${key}" has an empty step`).toBeGreaterThan(0);
      }
    }
  });
});
