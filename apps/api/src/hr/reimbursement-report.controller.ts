/**
 * Admin-only reimbursement report controller (HR-14).
 *
 * Three endpoints:
 *   GET /admin/reimbursement-reports          — aggregated rows (JSON)
 *   GET /admin/reimbursement-reports/export.csv  — streamed CSV
 *   GET /admin/reimbursement-reports/export.xlsx — streamed Excel (HR-13 US-6)
 *
 * Auth: JwtAuthGuard + RolesGuard('hr', 'system_admin', 'finance') mirrors the
 * EmployeeDashboardController pattern.
 *
 * TODO (post HR-13 merge): switch `amountIdr` → `reimbursementClaims.amountHomeCurrency`
 * once HR-13 adds the currency-converted column. The `currency` column already exists.
 *
 * NOTE (MEDIUM-2): IDR amounts under 9 trillion are safe in JS Number (2^53 limit is
 * ~9 quadrillion). No bigint refactor needed for realistic reimbursement totals.
 */
import { Controller, Get, Logger, Query, Req, Res, UseGuards, Inject } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { and, gte, lte, sql, eq, inArray } from 'drizzle-orm';
import { HttpStatus } from '@nestjs/common';
import { DB, type Db } from '@/db/db.module';
import { reimbursementClaims, employees, costCenters } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { StructuredHttpException } from '@/common/errors/structured-http.exception';
import { REIMB_ERROR_CODES } from '@/common/errors/reimbursement-error-codes';
import { buildXlsx } from '@/common/xlsx-builder';

// ─── Constants ──────────────────────────────────────────────────────────────────

/** Hard server-side cap: if more than this many rows would be returned, reject with REIMB_REPORT_TOO_LARGE. */
const ROW_CAP = 10_000;

// ─── Types ─────────────────────────────────────────────────────────────────────

export interface ReimbursementReportRow {
  month: string;
  status: string;
  employeeCode: string;
  employeeName: string;
  costCenter: string | null;
  country: string;
  /** claim category code (e.g. 'travel', 'meals') */
  category: string;
  /** currency column — reflects current schema; HR-13 will normalise home currency */
  currency: string;
  count: number;
  total: number;
}

export interface ReimbursementReportQuery {
  from?: string;
  to?: string;
  status?: string;
  country?: string;
  costCenter?: string;
  /**
   * Filter to one or more claim category codes. Accepts a single value
   * (?category=travel) or repeated/comma-joined values (?category=travel,meals).
   */
  category?: string | string[];
}

/** Normalise the `category` query param into a deduped array of non-empty codes. */
export function parseCategoryFilter(value: string | string[] | undefined): string[] {
  if (value === undefined) return [];
  const raw = Array.isArray(value) ? value : [value];
  const codes = raw
    .flatMap((v) => v.split(','))
    .map((v) => v.trim())
    .filter((v) => v.length > 0);
  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const code of codes) {
    if (seen.has(code)) continue;
    seen.add(code);
    deduped.push(code);
  }
  return deduped;
}

// ─── Helpers ───────────────────────────────────────────────────────────────────

const MONTH_RE = /^\d{4}-\d{2}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const FILENAME_SAFE_RE = /[^A-Za-z0-9_\-.]/g;

/** Validate and return a YYYY-MM month string from a YYYY-MM or YYYY-MM-DD value. */
export function parseMonthBoundary(value: string, _side: 'start' | 'end'): string {
  if (DATE_RE.test(value)) return value.slice(0, 7);
  if (MONTH_RE.test(value)) return value;
  throw new StructuredHttpException({
    status: HttpStatus.BAD_REQUEST,
    error: 'Bad Request',
    message: `Invalid date/month format: "${value}". Use YYYY-MM or YYYY-MM-DD.`,
    code: REIMB_ERROR_CODES.REPORT_DATE_RANGE_INVALID,
    field: 'filters',
  });
}

/** Strip characters outside [A-Za-z0-9_\-.] from a filename fragment to prevent header injection. */
export function sanitiseFilenameFragment(value: string): string {
  return value.replace(FILENAME_SAFE_RE, '');
}

export function isAdminRoleForReport(role: string): boolean {
  return role === 'hr' || role === 'system_admin';
}

/**
 * Build the CSV file content from report rows.
 *
 * CSV injection prevention: string fields starting with =, +, -, or @ are
 * prefixed with a single quote so spreadsheet applications treat them as text.
 */
export function buildCsv(rows: ReimbursementReportRow[]): string {
  const header =
    'month,status,employee_code,employee_name,cost_center,country,category,currency,count,total';

  const sanitiseCsvCell = (value: string): string => {
    if (/^[=+\-@]/.test(value)) {
      return `'${value}`;
    }
    return value;
  };

  const dataRows = rows.map((r) => {
    const stringFields = [
      r.month,
      r.status,
      r.employeeCode,
      r.employeeName,
      r.costCenter ?? '',
      r.country,
      r.category,
      r.currency,
    ].map(sanitiseCsvCell);

    const cells = [...stringFields, r.count, r.total];

    return cells
      .map((v) => {
        const s = String(v);
        if (s.includes(',') || s.includes('"') || s.includes('\n')) {
          return `"${s.replace(/"/g, '""')}"`;
        }
        return s;
      })
      .join(',');
  });

  return [header, ...dataRows].join('\n');
}

interface AuthedRequest extends Request {
  user: { id: string; email: string; role: string };
}

// ─── Controller ────────────────────────────────────────────────────────────────

@ApiTags('admin/reimbursement-reports')
@ApiBearerAuth()
@Controller('admin/reimbursement-reports')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('hr', 'system_admin', 'finance')
export class ReimbursementReportController {
  private readonly logger = new Logger(ReimbursementReportController.name);

  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * Aggregated reimbursement report with optional filters.
   *
   * Query params:
   *   from       YYYY-MM or YYYY-MM-DD (inclusive lower bound on month column)
   *   to         YYYY-MM or YYYY-MM-DD (inclusive upper bound on month column)
   *   status     filter to a single status value (e.g. 'approved', 'pending')
   *   country    filter to a country code (e.g. 'ID', 'VN')
   *   costCenter filter to a cost center name
   */
  @Get()
  async report(
    @Query() query: ReimbursementReportQuery,
  ): Promise<{ rows: ReimbursementReportRow[] }> {
    const rows = await this.fetchRows(query);
    return { rows };
  }

  /**
   * Same data as GET /, streamed as a UTF-8 CSV file.
   * Filename: reimbursement-report-<from>-<to>.csv
   */
  @Get('export.csv')
  async exportCsv(@Query() query: ReimbursementReportQuery, @Res() res: Response): Promise<void> {
    const rows = await this.fetchRows(query);
    const csv = buildCsv(rows);
    const from = sanitiseFilenameFragment(query.from ?? 'all');
    const to = sanitiseFilenameFragment(query.to ?? 'all');
    const filename = `reimbursement-report-${from}-${to}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  }

  /**
   * Same data as GET /, streamed as an Excel (.xlsx) file (HR-13 US-6).
   * Filename: reimbursement-report-<from>-<to>.xlsx
   */
  @Get('export.xlsx')
  async exportXlsx(
    @Query() query: ReimbursementReportQuery,
    @Req() req: AuthedRequest,
    @Res() res: Response,
  ): Promise<void> {
    this.logger.log(
      JSON.stringify({
        event: 'admin_export',
        resource: 'admin_reimbursement_report_xlsx',
        actorId: req.user.id,
        format: 'xlsx',
        from: query.from,
        to: query.to,
        country: query.country,
        costCenter: query.costCenter,
        status: query.status,
        category: query.category,
      }),
    );
    const rows = await this.fetchRows(query);
    const headers = [
      'Month',
      'Status',
      'Employee Code',
      'Employee Name',
      'Cost Center',
      'Country',
      'Category',
      'Currency',
      'Count',
      'Total',
    ];
    const dataRows = rows.map(
      (r) =>
        [
          r.month,
          r.status,
          r.employeeCode,
          r.employeeName,
          r.costCenter ?? '',
          r.country,
          r.category,
          r.currency,
          r.count,
          r.total,
        ] as const,
    );
    const xlsxBuffer = buildXlsx(headers, dataRows, 'Reimbursement Report');
    const from = sanitiseFilenameFragment(query.from ?? 'all');
    const to = sanitiseFilenameFragment(query.to ?? 'all');
    const filename = `reimbursement-report-${from}-${to}.xlsx`;
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(xlsxBuffer);
  }

  // ─── Private ─────────────────────────────────────────────────────────────────

  private async fetchRows(query: ReimbursementReportQuery): Promise<ReimbursementReportRow[]> {
    const conditions: ReturnType<typeof eq>[] = [];

    let fromMonth: string | undefined;
    let toMonth: string | undefined;

    if (query.from) {
      fromMonth = parseMonthBoundary(query.from, 'start');
      conditions.push(gte(reimbursementClaims.month, fromMonth));
    }
    if (query.to) {
      toMonth = parseMonthBoundary(query.to, 'end');
      conditions.push(lte(reimbursementClaims.month, toMonth));
    }

    if (fromMonth !== undefined && toMonth !== undefined && fromMonth > toMonth) {
      throw new StructuredHttpException({
        status: HttpStatus.BAD_REQUEST,
        error: 'Bad Request',
        message: 'The "from" date must not be after the "to" date.',
        code: REIMB_ERROR_CODES.REPORT_DATE_RANGE_INVALID,
        field: 'to',
      });
    }

    if (query.status) {
      conditions.push(eq(reimbursementClaims.status, query.status));
    }
    if (query.country) {
      conditions.push(eq(employees.countryCode, query.country));
    }
    if (query.costCenter) {
      conditions.push(eq(costCenters.name, query.costCenter));
    }
    const categories = parseCategoryFilter(query.category);
    if (categories.length === 1) {
      const [category] = categories;
      if (category) conditions.push(eq(reimbursementClaims.category, category));
    } else if (categories.length > 1) {
      conditions.push(inArray(reimbursementClaims.category, categories));
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    // Single aggregation query — groups by month, status, cost center, country, currency.
    // Fetch ROW_CAP + 1 rows to detect when the result set is too large.
    // TODO (HR-13): replace amountIdr with reimbursementClaims.amountHomeCurrency when available.
    const rawRows = await this.db
      .select({
        month: reimbursementClaims.month,
        status: reimbursementClaims.status,
        employeeCode: employees.employeeCode,
        employeeName: employees.fullName,
        costCenterName: costCenters.name,
        country: employees.countryCode,
        category: reimbursementClaims.category,
        currency: reimbursementClaims.currency,
        count: sql<number>`cast(count(*) as integer)`,
        total: sql<number>`cast(sum(${reimbursementClaims.amountIdr}) as bigint)`,
      })
      .from(reimbursementClaims)
      .innerJoin(employees, eq(employees.id, reimbursementClaims.employeeId))
      .leftJoin(costCenters, eq(costCenters.id, employees.costCenterId))
      .where(whereClause)
      .groupBy(
        reimbursementClaims.month,
        reimbursementClaims.status,
        employees.employeeCode,
        employees.fullName,
        employees.id,
        costCenters.name,
        employees.countryCode,
        reimbursementClaims.category,
        reimbursementClaims.currency,
      )
      .orderBy(reimbursementClaims.month, reimbursementClaims.status)
      .limit(ROW_CAP + 1);

    if (rawRows.length > ROW_CAP) {
      throw new StructuredHttpException({
        status: HttpStatus.BAD_REQUEST,
        error: 'Bad Request',
        message:
          'The report exceeds the maximum of 10,000 rows. Narrow the date range or apply additional filters.',
        code: REIMB_ERROR_CODES.REPORT_TOO_LARGE,
        field: 'filters',
      });
    }

    return rawRows.map((r) => ({
      month: r.month ?? '',
      status: r.status,
      employeeCode: r.employeeCode,
      employeeName: r.employeeName,
      costCenter: r.costCenterName ?? null,
      country: r.country,
      category: r.category,
      currency: r.currency,
      count: Number(r.count),
      total: Number(r.total),
    }));
  }
}
