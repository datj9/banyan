/**
 * Admin travel report controller (HR-13).
 *
 * Three endpoints:
 *   GET /admin/travel-reports          — paginated travel request rows (JSON)
 *   GET /admin/travel-reports/export.csv  — streamed CSV
 *   GET /admin/travel-reports/export.xlsx — streamed Excel file
 *
 * Auth: JwtAuthGuard + RolesGuard('hr', 'system_admin', 'finance')
 *
 * PII policy: employee fullName and email are shown (mirrors leave and
 * reimbursement report screens which already show employee names). The
 * dashboard card itself (travel-dashboard.controller.ts) is aggregate-only.
 *
 * Audit log: export routes write an audit entry per grill-result §Audit logging.
 *
 * TODO(tester): test CSV injection guard on destination field
 * TODO(tester): test date range validation rejects from > to
 * TODO(tester): test export.xlsx returns valid XLSX magic bytes
 * TODO(tester): test hasMore flag when row count exceeds ROW_LIMIT
 */
import {
  Controller,
  Get,
  HttpStatus,
  Inject,
  Logger,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { and, asc, desc, eq, gte, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { DB, type Db } from '@/db/db.module';
import { businessTravelRequests, costCenters, employees, travelExpenseLines } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { buildXlsx, sanitiseFilename } from '@/common/xlsx-builder';
import { StructuredHttpException } from '@/common/errors/structured-http.exception';
import { REIMB_ERROR_CODES } from '@/common/errors/reimbursement-error-codes';

// ─── Constants ────────────────────────────────────────────────────────────────

const ROW_LIMIT = 5_000;

// ─── Types ────────────────────────────────────────────────────────────────────

export interface TravelReportRow {
  id: string;
  employeeCode: string;
  fullName: string;
  costCenter: string | null;
  countryCode: string;
  destination: string;
  isInternational: boolean;
  startDate: string;
  endDate: string;
  status: string;
  submittedAt: string;
  /** Sum of convertedAmount for approved expense lines on this trip (IDR/home currency). Null when no approved lines. */
  approvedTotalConverted: string | null;
  /** Number of approved expense lines on this trip. */
  approvedLineCount: number;
}

// ─── Query validation ─────────────────────────────────────────────────────────

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const querySchema = z
  .object({
    from: z.string().regex(DATE_RE, 'from must be YYYY-MM-DD').optional(),
    to: z.string().regex(DATE_RE, 'to must be YYYY-MM-DD').optional(),
    status: z.enum(['pending', 'approved', 'rejected', 'cancelled']).optional(),
    country: z.string().max(10).optional(),
    employeeId: z.string().uuid().optional(),
    /** Filter to trips that have at least one approved expense line in this currency */
    originalCurrency: z.string().length(3).toUpperCase().optional(),
  })
  .strict();

type TravelReportQuery = z.infer<typeof querySchema>;

// ─── CSV builder ──────────────────────────────────────────────────────────────

const CSV_HEADERS = [
  'employee_code',
  'full_name',
  'cost_center',
  'country',
  'destination',
  'international',
  'start_date',
  'end_date',
  'status',
  'submitted_at',
  'approved_line_count',
  'approved_total_converted',
] as const;

const CSV_INJECTION_RE = /^[=+\-@]/;

function sanitiseCsvCell(value: string): string {
  if (CSV_INJECTION_RE.test(value)) return `'${value}`;
  return value;
}

export function buildTravelCsv(rows: TravelReportRow[]): string {
  const header = CSV_HEADERS.join(',');
  const dataRows = rows.map((r) => {
    const stringCells = [
      r.employeeCode,
      r.fullName,
      r.costCenter ?? '',
      r.countryCode,
      r.destination,
    ].map(sanitiseCsvCell);

    const cells = [
      ...stringCells,
      r.isInternational ? 'yes' : 'no',
      r.startDate,
      r.endDate,
      r.status,
      r.submittedAt,
      String(r.approvedLineCount),
      r.approvedTotalConverted ?? '',
    ];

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

// ─── Controller ───────────────────────────────────────────────────────────────

interface AuthedRequest extends Request {
  user: { id: string; email: string; role: string };
}

@ApiTags('admin/travel-reports')
@ApiBearerAuth()
@Controller('admin/travel-reports')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('hr', 'system_admin', 'finance')
export class TravelReportController {
  private readonly logger = new Logger(TravelReportController.name);

  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  async report(
    @Query() rawQuery: Record<string, string>,
  ): Promise<{ rows: TravelReportRow[]; hasMore: boolean }> {
    const query = this.parseQuery(rawQuery);
    const rows = await this.fetchRows(query, ROW_LIMIT + 1);
    const hasMore = rows.length > ROW_LIMIT;
    return { rows: rows.slice(0, ROW_LIMIT), hasMore };
  }

  @Get('export.csv')
  async exportCsv(
    @Query() rawQuery: Record<string, string>,
    @Req() req: AuthedRequest,
    @Res() res: Response,
  ): Promise<void> {
    const query = this.parseQuery(rawQuery);
    const rows = await this.fetchRows(query, ROW_LIMIT);
    const csv = buildTravelCsv(rows);
    const filename = this.buildFilename(query, 'csv');

    void this.logExport(req, query, 'csv');

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  }

  @Get('export.xlsx')
  async exportXlsx(
    @Query() rawQuery: Record<string, string>,
    @Req() req: AuthedRequest,
    @Res() res: Response,
  ): Promise<void> {
    const query = this.parseQuery(rawQuery);
    const rows = await this.fetchRows(query, ROW_LIMIT);
    const filename = this.buildFilename(query, 'xlsx');

    const headers = [
      'Employee Code',
      'Full Name',
      'Cost Center',
      'Country',
      'Destination',
      'International',
      'Start Date',
      'End Date',
      'Status',
      'Submitted At',
      'Approved Lines',
      'Approved Total (Converted)',
    ];

    const dataRows = rows.map(
      (r) =>
        [
          r.employeeCode,
          r.fullName,
          r.costCenter ?? '',
          r.countryCode,
          r.destination,
          r.isInternational ? 'Yes' : 'No',
          r.startDate,
          r.endDate,
          r.status,
          r.submittedAt,
          r.approvedLineCount,
          r.approvedTotalConverted ?? '',
        ] as const,
    );

    const xlsxBuffer = buildXlsx(headers, dataRows, 'Travel Report');

    void this.logExport(req, query, 'xlsx');

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(xlsxBuffer);
  }

  // ─── Private ──────────────────────────────────────────────────────────────

  private parseQuery(rawQuery: Record<string, string>): TravelReportQuery {
    const parsed = querySchema.parse(rawQuery);
    if (parsed.from && parsed.to && parsed.from > parsed.to) {
      throw new StructuredHttpException({
        status: HttpStatus.BAD_REQUEST,
        error: 'Bad Request',
        message: 'The "from" date must not be after the "to" date.',
        code: REIMB_ERROR_CODES.REPORT_DATE_RANGE_INVALID,
        field: 'to',
      });
    }
    return parsed;
  }

  private async fetchRows(query: TravelReportQuery, limit: number): Promise<TravelReportRow[]> {
    const conditions: ReturnType<typeof eq>[] = [];

    if (query.from) conditions.push(gte(businessTravelRequests.startDate, new Date(query.from)));
    if (query.to) conditions.push(lte(businessTravelRequests.startDate, new Date(query.to)));
    if (query.status) conditions.push(eq(businessTravelRequests.status, query.status));
    if (query.country) conditions.push(eq(employees.countryCode, query.country));
    if (query.employeeId) conditions.push(eq(businessTravelRequests.employeeId, query.employeeId));
    if (query.originalCurrency) {
      // Filter to trips that have at least one approved line in the given currency
      conditions.push(
        sql`EXISTS (
          SELECT 1 FROM ${travelExpenseLines}
          WHERE ${travelExpenseLines.tripId} = ${businessTravelRequests.id}
            AND ${travelExpenseLines.lineStatus} = 'approved'
            AND ${travelExpenseLines.originalCurrency} = ${query.originalCurrency}
        )`,
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const rawRows = await this.db
      .select({
        id: businessTravelRequests.id,
        employeeCode: employees.employeeCode,
        fullName: employees.fullName,
        costCenter: costCenters.name,
        countryCode: employees.countryCode,
        destination: businessTravelRequests.destination,
        isInternational: businessTravelRequests.isInternational,
        startDate: businessTravelRequests.startDate,
        endDate: businessTravelRequests.endDate,
        status: businessTravelRequests.status,
        submittedAt: businessTravelRequests.submittedAt,
        // Scalar subqueries for approved-line aggregates per trip
        approvedTotalConverted: sql<string | null>`(
          SELECT cast(sum(${travelExpenseLines.convertedAmount}) as text)
          FROM ${travelExpenseLines}
          WHERE ${travelExpenseLines.tripId} = ${businessTravelRequests.id}
            AND ${travelExpenseLines.lineStatus} = 'approved'
        )`,
        approvedLineCount: sql<number>`(
          SELECT count(*)::int
          FROM ${travelExpenseLines}
          WHERE ${travelExpenseLines.tripId} = ${businessTravelRequests.id}
            AND ${travelExpenseLines.lineStatus} = 'approved'
        )`,
      })
      .from(businessTravelRequests)
      .innerJoin(employees, eq(employees.id, businessTravelRequests.employeeId))
      .leftJoin(costCenters, eq(costCenters.id, employees.costCenterId))
      .where(whereClause)
      .orderBy(desc(businessTravelRequests.submittedAt), asc(businessTravelRequests.id))
      .limit(limit);

    return rawRows.map((r) => ({
      id: r.id,
      employeeCode: r.employeeCode,
      fullName: r.fullName,
      costCenter: r.costCenter ?? null,
      countryCode: r.countryCode,
      destination: r.destination,
      isInternational: r.isInternational,
      startDate: r.startDate.toISOString().slice(0, 10),
      endDate: r.endDate.toISOString().slice(0, 10),
      status: r.status,
      submittedAt: r.submittedAt.toISOString().slice(0, 19).replace('T', ' '),
      approvedTotalConverted: r.approvedTotalConverted,
      approvedLineCount: r.approvedLineCount ?? 0,
    }));
  }

  private buildFilename(query: TravelReportQuery, ext: 'csv' | 'xlsx'): string {
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const fromPart = sanitiseFilename(query.from ?? 'all');
    const toPart = sanitiseFilename(query.to ?? 'all');
    return `travel-report-${fromPart}-${toPart}-${today}.${ext}`;
  }

  private logExport(req: AuthedRequest, query: TravelReportQuery, format: 'csv' | 'xlsx'): void {
    // A.12.4 audit trail: log every export action via structured logger.
    // A dedicated audit_log table write can be added in a follow-up when
    // the generic audit_log schema is available.
    this.logger.log(
      JSON.stringify({
        event: 'admin_export',
        resource: 'travel-reports',
        actorId: req.user.id,
        format,
        from: query.from ?? null,
        to: query.to ?? null,
      }),
    );
  }
}
