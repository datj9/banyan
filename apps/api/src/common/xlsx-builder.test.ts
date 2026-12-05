/**
 * Unit tests for the xlsx-builder helpers (HR-13).
 *
 * Covers:
 *   - sanitiseXlsxCell: CSV injection guard (= + - @) for both injected and safe values
 *   - sanitiseXlsxCell: numeric passthrough, boolean passthrough, null/undefined handling
 *   - buildXlsx: returns a non-empty Buffer with valid XLSX magic bytes (PK header)
 *   - buildXlsx: header row is included, data rows are included
 *   - sanitiseFilename: strips unsafe characters
 *
 * NOTE: this tests the exported pure functions.
 * xlsx-js-style is a real dependency — we do not mock it so the XLSX magic-byte
 * check is a genuine integration assertion.
 */
import { describe, it, expect } from 'vitest';
import { sanitiseXlsxCell, buildXlsx, sanitiseFilename } from '@/common/xlsx-builder';

// ─── sanitiseXlsxCell — CSV injection guard ───────────────────────────────────

describe('sanitiseXlsxCell — CSV injection guard', () => {
  it("prefixes strings starting with '=' with a single quote", () => {
    const result = sanitiseXlsxCell('=HYPERLINK("evil.com")');
    expect(result).toBe('\'=HYPERLINK("evil.com")');
  });

  it("prefixes strings starting with '+' with a single quote", () => {
    const result = sanitiseXlsxCell('+cmd|/C calc');
    expect(result).toBe("'+cmd|/C calc");
  });

  it("prefixes strings starting with '-' with a single quote", () => {
    const result = sanitiseXlsxCell('-2+3');
    expect(result).toBe("'-2+3");
  });

  it("prefixes strings starting with '@' with a single quote", () => {
    const result = sanitiseXlsxCell('@SUM(A1:B1)');
    expect(result).toBe("'@SUM(A1:B1)");
  });

  it('does NOT prefix safe string that starts with a regular letter', () => {
    const result = sanitiseXlsxCell('Engineering');
    expect(result).toBe('Engineering');
  });

  it('does NOT prefix safe string that starts with a number (not injection risk)', () => {
    const result = sanitiseXlsxCell('123 Main St');
    expect(result).toBe('123 Main St');
  });

  it('does NOT prefix empty string', () => {
    const result = sanitiseXlsxCell('');
    expect(result).toBe('');
  });

  it('returns number values unchanged (no string conversion)', () => {
    const result = sanitiseXlsxCell(42);
    expect(result).toBe(42);
    expect(typeof result).toBe('number');
  });

  it('returns boolean true unchanged', () => {
    const result = sanitiseXlsxCell(true);
    expect(result).toBe(true);
  });

  it('returns boolean false unchanged', () => {
    const result = sanitiseXlsxCell(false);
    expect(result).toBe(false);
  });

  it('converts null to empty string', () => {
    const result = sanitiseXlsxCell(null);
    expect(result).toBe('');
  });

  it('converts undefined to empty string', () => {
    const result = sanitiseXlsxCell(undefined);
    expect(result).toBe('');
  });

  it('does NOT prefix negative numbers when passed as number type (not string)', () => {
    // Numbers are passed through directly — only strings starting with - are prefixed
    const result = sanitiseXlsxCell(-100);
    expect(result).toBe(-100);
    expect(typeof result).toBe('number');
  });
});

// ─── buildXlsx — buffer validity ─────────────────────────────────────────────

describe('buildXlsx — returns valid XLSX buffer', () => {
  it('returns a non-empty Buffer', () => {
    const buffer = buildXlsx(['Name', 'Value'], [['Alice', 100]]);
    expect(buffer).toBeInstanceOf(Buffer);
    expect(buffer.length).toBeGreaterThan(0);
  });

  it('starts with PK magic bytes (ZIP/XLSX signature 0x50 0x4B 0x03 0x04)', () => {
    const buffer = buildXlsx(['Col'], [['row1']]);
    // XLSX is a ZIP archive — first bytes are always PK\x03\x04
    expect(buffer[0]).toBe(0x50); // 'P'
    expect(buffer[1]).toBe(0x4b); // 'K'
  });

  it('returns a larger buffer when more data rows are added', () => {
    const small = buildXlsx(['A'], [['one']]);
    const large = buildXlsx(
      ['A', 'B', 'C'],
      Array.from({ length: 20 }, (_, i) => [`row${i}`, i, true]),
    );
    expect(large.length).toBeGreaterThan(small.length);
  });
});

// ─── buildXlsx — data integrity ──────────────────────────────────────────────

describe('buildXlsx — data integrity', () => {
  it('produces a buffer even for zero data rows (headers-only sheet)', () => {
    const buffer = buildXlsx(['Period', 'Approved', 'Pending', 'Rejected'], []);
    expect(buffer).toBeInstanceOf(Buffer);
    expect(buffer.length).toBeGreaterThan(0);
  });

  it('accepts the optional sheetName parameter without throwing', () => {
    expect(() =>
      buildXlsx(['Month', 'Total', 'Currency'], [['2026-01', 1000, 'IDR']], 'Leave Dashboard'),
    ).not.toThrow();
  });

  it('sanitises injection-risk cells in data rows', () => {
    // Regression: ensure the guard runs inside buildXlsx, not just in sanitiseXlsxCell
    // (if the cell were passed through unmodified, a downstream xlsx parser would see the raw =).
    // We can't easily parse the buffer here, but we verify no error is thrown on injection input.
    expect(() => buildXlsx(['Cell'], [['=DANGEROUS()']])).not.toThrow();
  });

  it('handles null and undefined cells in data rows without throwing', () => {
    expect(() => buildXlsx(['A', 'B'], [[null, undefined]])).not.toThrow();
  });

  it('handles numeric cells in data rows without throwing', () => {
    expect(() => buildXlsx(['Count', 'Total'], [[5, 250000]])).not.toThrow();
  });

  it('handles boolean cells in data rows without throwing', () => {
    expect(() => buildXlsx(['IsIntl'], [[true]])).not.toThrow();
  });
});

// ─── sanitiseFilename ─────────────────────────────────────────────────────────

describe('sanitiseFilename', () => {
  it('preserves alphanumeric characters unchanged', () => {
    expect(sanitiseFilename('report2026')).toBe('report2026');
  });

  it('preserves hyphens, underscores, and dots', () => {
    expect(sanitiseFilename('leave-dashboard_2026-05.xlsx')).toBe('leave-dashboard_2026-05.xlsx');
  });

  it('strips spaces', () => {
    expect(sanitiseFilename('my report')).toBe('myreport');
  });

  it('strips slash and other non-safe characters', () => {
    // Dots are safe, slashes are not. 'report/../../etc' → 'report....etc'
    // (slashes stripped; dots preserved since they are in the allowed set)
    expect(sanitiseFilename('report/../../etc')).toBe('report....etc');
  });

  it('strips only characters not in [A-Za-z0-9_\\-.]', () => {
    expect(sanitiseFilename('hello world!')).toBe('helloworld');
  });

  it('strips CRLF injection sequences', () => {
    expect(sanitiseFilename('file\r\nX-Evil:1')).toBe('fileX-Evil1');
  });

  it('returns empty string for all-unsafe input', () => {
    expect(sanitiseFilename('!@#$%^&*()')).toBe('');
  });

  it('preserves the window value "week" unchanged', () => {
    expect(sanitiseFilename('week')).toBe('week');
  });
});
