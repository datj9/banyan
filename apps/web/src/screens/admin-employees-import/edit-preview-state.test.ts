/**
 * Unit tests for edit-preview-state.ts pure functions.
 * No React imports needed — all functions are plain and synchronous.
 */

import { describe, it, expect } from 'vitest';
import {
  deriveInitialRows,
  applyCellEdit,
  deleteRow,
  countErrors,
  type EditableRow,
  type RowValidation,
} from '@/screens/admin-employees-import/edit-preview-state';

// ─── deriveInitialRows ────────────────────────────────────────────────────────

describe('deriveInitialRows', () => {
  it('produces one EditableRow per rawRow with a stable id', () => {
    const rawRows = [
      { Email: 'alice@example.com', Name: 'Alice' },
      { Email: 'bob@example.com', Name: 'Bob' },
    ];
    const mapping = { Email: 'email' as const, Name: 'fullName' as const };
    const headers = ['Email', 'Name'];

    const rows = deriveInitialRows(rawRows, mapping, headers);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.id).toBeTruthy();
    expect(rows[1]!.id).toBeTruthy();
    // IDs should be different
    expect(rows[0]!.id).not.toBe(rows[1]!.id);
  });

  it('populates values from the mapping', () => {
    const rawRows = [{ 'Email Col': 'charlie@example.com', Job: 'manager' }];
    const mapping = { 'Email Col': 'email' as const, Job: 'jobGrade' as const };
    const headers = ['Email Col', 'Job'];

    const rows = deriveInitialRows(rawRows, mapping, headers);
    expect(rows[0]!.values.email).toBe('charlie@example.com');
    expect(rows[0]!.values.jobGrade).toBe('manager');
  });

  it('skips empty values', () => {
    const rawRows = [{ Email: '', Name: 'Dave' }];
    const mapping = { Email: 'email' as const, Name: 'fullName' as const };
    const headers = ['Email', 'Name'];

    const rows = deriveInitialRows(rawRows, mapping, headers);
    expect(rows[0]!.values.email).toBeUndefined();
    expect(rows[0]!.values.fullName).toBe('Dave');
  });

  it('skips ignored columns', () => {
    const rawRows = [{ Email: 'x@y.z', Noise: 'value' }];
    const mapping = { Email: 'email' as const, Noise: 'ignore' as const };
    const headers = ['Email', 'Noise'];

    const rows = deriveInitialRows(rawRows, mapping, headers);
    expect(Object.keys(rows[0]!.values)).toEqual(['email']);
  });
});

// ─── applyCellEdit ────────────────────────────────────────────────────────────

describe('applyCellEdit', () => {
  it('returns a new array without mutating the input', () => {
    const original: EditableRow[] = [{ id: 'row-1', values: { email: 'old@example.com' } }];
    const updated = applyCellEdit(original, 'row-1', 'email', 'new@example.com');

    expect(updated).not.toBe(original);
    expect(updated[0]).not.toBe(original[0]);
    expect(updated[0]!.values.email).toBe('new@example.com');
    // Original is unchanged
    expect(original[0]!.values.email).toBe('old@example.com');
  });

  it('only modifies the row matching the given id', () => {
    const original: EditableRow[] = [
      { id: 'row-1', values: { email: 'a@example.com' } },
      { id: 'row-2', values: { email: 'b@example.com' } },
    ];
    const updated = applyCellEdit(original, 'row-1', 'email', 'z@example.com');

    expect(updated[0]!.values.email).toBe('z@example.com');
    expect(updated[1]!.values.email).toBe('b@example.com');
  });
});

// ─── deleteRow ────────────────────────────────────────────────────────────────

describe('deleteRow', () => {
  it('removes the row and its validation entry', () => {
    const rows: EditableRow[] = [
      { id: 'row-1', values: { email: 'a@example.com' } },
      { id: 'row-2', values: { email: 'b@example.com' } },
    ];
    const validations = new Map<string, RowValidation>([
      ['row-1', { cellErrors: { email: 'error' }, warnings: {} }],
      ['row-2', { cellErrors: {}, warnings: {} }],
    ]);

    const result = deleteRow(rows, validations, 'row-1');

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]!.id).toBe('row-2');
    expect(result.validations.has('row-1')).toBe(false);
    expect(result.validations.has('row-2')).toBe(true);
  });

  it('returns new array and new map (immutable)', () => {
    const rows: EditableRow[] = [{ id: 'row-1', values: {} }];
    const validations = new Map<string, RowValidation>();

    const result = deleteRow(rows, validations, 'row-1');

    expect(result.rows).not.toBe(rows);
    expect(result.validations).not.toBe(validations);
  });
});

// ─── countErrors ─────────────────────────────────────────────────────────────

describe('countErrors', () => {
  it('returns 0 when only warnings are set (no cellErrors)', () => {
    const validations = new Map<string, RowValidation>([
      ['row-1', { cellErrors: {}, warnings: { email: 'email already exists' } }],
    ]);
    expect(countErrors(validations)).toBe(0);
  });

  it('sums per-cell errors across all rows', () => {
    const validations = new Map<string, RowValidation>([
      ['row-1', { cellErrors: { email: 'error1' }, warnings: {} }],
      ['row-2', { cellErrors: { email: 'error2' }, warnings: {} }],
      ['row-3', { cellErrors: { email: 'error3' }, warnings: {} }],
    ]);
    expect(countErrors(validations)).toBe(3);
  });

  it('counts multiple cell errors on one row correctly', () => {
    const validations = new Map<string, RowValidation>([
      [
        'row-1',
        { cellErrors: { jobGrade: 'bad grade', countryCode: 'bad country' }, warnings: {} },
      ],
    ]);
    expect(countErrors(validations)).toBe(2);
  });

  it('returns 0 for empty validations map', () => {
    expect(countErrors(new Map())).toBe(0);
  });

  // AC6: warnings-only rows do NOT count as errors (import button stays enabled)
  it('ignores warning-only rows in the total error count (AC6/AC7)', () => {
    const validations = new Map<string, RowValidation>([
      ['row-1', { cellErrors: {}, warnings: { email: 'will be skipped' } }],
      ['row-2', { cellErrors: { email: 'error' }, warnings: {} }],
    ]);
    // Only row-2 has a real error
    expect(countErrors(validations)).toBe(1);
  });
});

// ─── deleteRow edge cases ─────────────────────────────────────────────────────

describe('deleteRow — edge cases', () => {
  // Edge case from grill: delete row while validation is in flight
  // The validate result for the deleted row must be discarded.
  // deleteRow removes the row id from validations so even if onResult fires
  // later, the id won't be in editableRows and won't be re-added.
  it('removes the row id from validations so stale results can be discarded', () => {
    const rows: EditableRow[] = [
      { id: 'row-pending', values: { email: 'pending@example.com' } },
      { id: 'row-keep', values: { email: 'keep@example.com' } },
    ];
    const validations = new Map<string, RowValidation>([
      ['row-pending', { cellErrors: {}, warnings: {} }],
      ['row-keep', { cellErrors: {}, warnings: {} }],
    ]);

    const result = deleteRow(rows, validations, 'row-pending');

    // The deleted row is gone — if a pending validate response fires with index 0,
    // the caller looks up rows[0].id but 'row-pending' is no longer in validations.
    expect(result.validations.has('row-pending')).toBe(false);
    expect(result.rows.every((r) => r.id !== 'row-pending')).toBe(true);
  });

  // Deleting a non-existent id is a no-op (defensive)
  it('returns unchanged arrays when the rowId does not exist', () => {
    const rows: EditableRow[] = [{ id: 'row-1', values: { email: 'a@example.com' } }];
    const validations = new Map<string, RowValidation>([
      ['row-1', { cellErrors: {}, warnings: {} }],
    ]);

    const result = deleteRow(rows, validations, 'non-existent');

    expect(result.rows).toHaveLength(1);
    expect(result.validations.size).toBe(1);
  });
});

// ─── applyCellEdit edge cases ─────────────────────────────────────────────────

describe('applyCellEdit — edge cases', () => {
  // Edge case from grill: clearing email cell (empty string)
  it('stores empty string when email is cleared (empty email edge case)', () => {
    const rows: EditableRow[] = [{ id: 'row-1', values: { email: 'user@example.com' } }];
    const updated = applyCellEdit(rows, 'row-1', 'email', '');
    expect(updated[0]!.values.email).toBe('');
  });

  // Non-matching rowId leaves other rows unchanged
  it('returns original rows unchanged when rowId does not match any row', () => {
    const rows: EditableRow[] = [{ id: 'row-1', values: { email: 'a@example.com' } }];
    const updated = applyCellEdit(rows, 'no-match', 'email', 'z@example.com');
    expect(updated[0]!.values.email).toBe('a@example.com');
    // Returns a new array reference (immutable) even though no change occurred
    expect(updated).not.toBe(rows);
  });
});

// ─── deriveInitialRows edge cases ─────────────────────────────────────────────

describe('deriveInitialRows — edge cases', () => {
  // AC9: handles 1000 rows without error
  it('handles 1000 raw rows without error (1000-row hard cap boundary)', () => {
    const rawRows = Array.from({ length: 1000 }, (_, i) => ({
      Email: `user${i}@example.com`,
    }));
    const mapping = { Email: 'email' as const };
    const headers = ['Email'];

    const rows = deriveInitialRows(rawRows, mapping, headers);
    expect(rows).toHaveLength(1000);
    // Each row should have a unique id
    const ids = new Set(rows.map((r) => r.id));
    expect(ids.size).toBe(1000);
  });

  // All columns mapped to 'ignore' produces empty values
  it('produces empty values when all columns are mapped to ignore', () => {
    const rawRows = [{ Noise: 'irrelevant data' }];
    const mapping = { Noise: 'ignore' as const };
    const headers = ['Noise'];

    const rows = deriveInitialRows(rawRows, mapping, headers);
    expect(rows).toHaveLength(1);
    expect(Object.keys(rows[0]!.values)).toHaveLength(0);
  });

  // Empty rawRows produces empty result
  it('returns empty array for empty rawRows input', () => {
    const rows = deriveInitialRows([], {}, []);
    expect(rows).toHaveLength(0);
  });
});
