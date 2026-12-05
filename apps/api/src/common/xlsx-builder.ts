/**
 * Shared XLSX builder helper.
 *
 * Wraps xlsx-js-style with:
 *   - CSV-injection guard matching reimbursement-report.controller.ts `buildCsv()`:
 *     string cells starting with `=`, `+`, `-`, or `@` are prefixed with `'`
 *     so spreadsheet applications treat them as text literals.
 *   - A typed `buildXlsx` function that accepts a header row + data rows and
 *     returns a `Buffer` suitable for `res.send()`.
 *
 * TODO(tester): test that cells starting with = + - @ are prefixed with '
 * TODO(tester): test that the returned buffer is a valid XLSX binary (magic bytes)
 */
import * as XLSX from 'xlsx-js-style';

// ─── CSV injection guard ─────────────────────────────────────────────────────

const CSV_INJECTION_RE = /^[=+\-@]/;

/**
 * Sanitise a cell value for spreadsheet safety.
 *
 * Numbers are returned as-is so xlsx renders them as numeric cells.
 * Strings that start with injection-risk characters are prefixed with `'`
 * (same rule as `buildCsv()` in reimbursement-report.controller.ts).
 * `null` / `undefined` become empty strings.
 */
export function sanitiseXlsxCell(
  value: string | number | boolean | null | undefined,
): string | number | boolean {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (CSV_INJECTION_RE.test(value)) return `'${value}`;
  return value;
}

// ─── XLSX builder ────────────────────────────────────────────────────────────

export type XlsxRow = ReadonlyArray<string | number | boolean | null | undefined>;

/**
 * Build an XLSX file buffer from a list of headers and data rows.
 *
 * @param headers  Column header strings (first row, bold).
 * @param rows     Data rows — each element corresponds to a header column.
 * @param sheetName  Optional sheet name (defaults to 'Sheet1').
 * @returns Buffer containing the XLSX file content.
 */
export function buildXlsx(
  headers: readonly string[],
  rows: readonly XlsxRow[],
  sheetName = 'Sheet1',
): Buffer {
  const aoa: (string | number | boolean)[][] = [
    headers.map((h) => h),
    ...rows.map((row) =>
      headers.map((_, colIdx) => {
        const cell = row[colIdx];
        return sanitiseXlsxCell(cell);
      }),
    ),
  ];

  const worksheet = XLSX.utils.aoa_to_sheet(aoa);

  // Bold the header row
  const headerRange = XLSX.utils.decode_range(worksheet['!ref'] ?? 'A1');
  for (let colIndex = headerRange.s.c; colIndex <= headerRange.e.c; colIndex++) {
    const cellRef = XLSX.utils.encode_cell({ r: 0, c: colIndex });
    const cell = worksheet[cellRef] as XLSX.CellObject | undefined;
    if (cell) {
      cell.s = { font: { bold: true } };
    }
  }

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);

  const xlsxBuffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  return xlsxBuffer;
}

// ─── Filename sanitiser (mirrors reimbursement-report.controller.ts) ─────────

const FILENAME_SAFE_RE = /[^A-Za-z0-9_\-.]/g;

/** Strip characters outside [A-Za-z0-9_\-.] from a filename fragment. */
export function sanitiseFilename(value: string): string {
  return value.replace(FILENAME_SAFE_RE, '');
}
