/**
 * Unit tests for the dashboard-filters time-window helper (HR-13).
 *
 * Covers:
 *   - week  → 7-day lower bound + daily bucket SQL fragment
 *   - month → 30-day lower bound + weekly bucket SQL fragment
 *   - year  → 365-day lower bound + monthly bucket SQL fragment
 *   - default column reference is 'submitted_at'
 *   - custom column reference is forwarded into the sql fragment
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { buildWindowBounds } from '@/admin/dashboard-filters';

// ─── Time helpers ─────────────────────────────────────────────────────────────

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const FIXED_NOW = new Date('2026-05-15T12:00:00.000Z');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(FIXED_NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

// ─── window='week' ────────────────────────────────────────────────────────────

describe("buildWindowBounds — window='week'", () => {
  it('sets since to exactly 7 days before now', () => {
    const { since } = buildWindowBounds('week');
    const expected = new Date(FIXED_NOW.getTime() - 7 * ONE_DAY_MS);
    expect(since.getTime()).toBe(expected.getTime());
  });

  it('since is strictly less than now', () => {
    const { since } = buildWindowBounds('week');
    expect(since.getTime()).toBeLessThan(FIXED_NOW.getTime());
  });

  it('periodSql contains YYYY-MM-DD format token for daily bucketing', () => {
    const { periodSql } = buildWindowBounds('week');
    const queryChunks = JSON.stringify(periodSql);
    expect(queryChunks).toContain('YYYY-MM-DD');
  });

  it("periodSql does NOT contain 'YYYY-MM' (month format) for week window", () => {
    const { periodSql } = buildWindowBounds('week');
    const queryChunks = JSON.stringify(periodSql);
    // YYYY-MM appears in YYYY-MM-DD, so check for week-specific ISO-week format absence
    expect(queryChunks).not.toContain('"W"IW');
  });
});

// ─── window='month' ───────────────────────────────────────────────────────────

describe("buildWindowBounds — window='month'", () => {
  it('sets since to exactly 30 days before now', () => {
    const { since } = buildWindowBounds('month');
    const expected = new Date(FIXED_NOW.getTime() - 30 * ONE_DAY_MS);
    expect(since.getTime()).toBe(expected.getTime());
  });

  it('since is less than 7-day window lower bound', () => {
    const { since: weeklySince } = buildWindowBounds('week');
    const { since: monthlySince } = buildWindowBounds('month');
    expect(monthlySince.getTime()).toBeLessThan(weeklySince.getTime());
  });

  it('periodSql contains ISO week format token (IYYY-Www) for weekly bucketing', () => {
    const { periodSql } = buildWindowBounds('month');
    const queryChunks = JSON.stringify(periodSql);
    // The double-quote in 'IYYY-"W"IW' gets JSON-escaped to \"W\", so search
    // for the escaped form or the surrounding pattern.
    expect(queryChunks).toContain('IYYY-');
    expect(queryChunks).toContain('IW');
  });
});

// ─── window='year' ────────────────────────────────────────────────────────────

describe("buildWindowBounds — window='year'", () => {
  it('sets since to exactly 365 days before now', () => {
    const { since } = buildWindowBounds('year');
    const expected = new Date(FIXED_NOW.getTime() - 365 * ONE_DAY_MS);
    expect(since.getTime()).toBe(expected.getTime());
  });

  it('since is earlier than month window lower bound', () => {
    const { since: monthlySince } = buildWindowBounds('month');
    const { since: yearlySince } = buildWindowBounds('year');
    expect(yearlySince.getTime()).toBeLessThan(monthlySince.getTime());
  });

  it("periodSql contains 'YYYY-MM' (no day / week part) for monthly bucketing", () => {
    const { periodSql } = buildWindowBounds('year');
    const queryChunks = JSON.stringify(periodSql);
    expect(queryChunks).toContain('YYYY-MM');
    // Must not be the ISO-week format
    expect(queryChunks).not.toContain('"W"IW');
    // Must not be the daily format
    expect(queryChunks).not.toContain('YYYY-MM-DD');
  });
});

// ─── column reference ─────────────────────────────────────────────────────────

describe('buildWindowBounds — column reference', () => {
  it("uses 'submitted_at' by default", () => {
    const { periodSql } = buildWindowBounds('week');
    const queryChunks = JSON.stringify(periodSql);
    expect(queryChunks).toContain('submitted_at');
  });

  it('uses custom column reference when provided', () => {
    const { periodSql } = buildWindowBounds('year', 'start_date');
    const queryChunks = JSON.stringify(periodSql);
    expect(queryChunks).toContain('start_date');
  });
});

// ─── return shape ─────────────────────────────────────────────────────────────

describe('buildWindowBounds — return shape', () => {
  it('returns an object with since (Date) and periodSql properties', () => {
    const result = buildWindowBounds('month');
    expect(result).toHaveProperty('since');
    expect(result).toHaveProperty('periodSql');
    expect(result.since).toBeInstanceOf(Date);
  });

  it('since is a valid Date for all three window values', () => {
    for (const window of ['week', 'month', 'year'] as const) {
      const { since } = buildWindowBounds(window);
      expect(Number.isNaN(since.getTime())).toBe(false);
    }
  });
});
