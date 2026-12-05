/**
 * Admin leave dashboard controller (HR-13).
 *
 * Endpoint: GET /admin/leave/dashboard
 *
 * Returns aggregate leave request data for the admin dashboard:
 *   - stacked bar by month (approved/pending/rejected × last N months)
 *   - KPI: pending count, avg approval time (approximated as null until
 *     a resolvedAt column is added to the schema)
 *
 * Auth: JwtAuthGuard + RolesGuard('hr', 'system_admin')
 * PII: no employee names in response — pure aggregates only.
 *
 * TODO(tester): test window=week, window=month, window=year produce correct buckets
 * TODO(tester): test country filter excludes non-matching rows
 * TODO(tester): test empty result set returns empty arrays (not 500)
 */
import { Controller, Get, Inject, Logger, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { and, count, eq, gte, isNotNull, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { DB, type Db } from '@/db/db.module';
import { costCenters, employees, leaveRequests } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { buildWindowBounds } from '@/admin/dashboard-filters';
import { buildXlsx, sanitiseFilename } from '@/common/xlsx-builder';

interface AuthedRequest extends Request {
  user: { id: string; email: string; role: string };
}

const CSV_INJECTION_RE = /^[=+\-@]/;
function sanitiseCsvCellLeave(value: string): string {
  return CSV_INJECTION_RE.test(value) ? `'${value}` : value;
}

export function buildLeaveDashboardCsv(buckets: LeaveBarBucket[]): string {
  const header = 'period,approved,pending,rejected';
  const rows = buckets.map((b) => {
    const period = sanitiseCsvCellLeave(b.period);
    return [period, b.approved, b.pending, b.rejected].join(',');
  });
  return [header, ...rows].join('\n');
}

// ─── Response types ───────────────────────────────────────────────────────────

export interface LeaveBarBucket {
  /** ISO period label: YYYY-MM-DD (week), YYYY-Www (month), YYYY-MM (year) */
  period: string;
  approved: number;
  pending: number;
  rejected: number;
}

export interface LeaveDashboardDto {
  buckets: LeaveBarBucket[];
  pendingCount: number;
  /** Avg hours from submission to resolution. null until resolvedAt column exists. */
  avgApprovalHours: number | null;
}

// Admin leave calendar response types
export interface AdminLeaveCalendarEntry {
  employeeName: string;
  employeeCode: string;
  costCenterName: string | null;
  countryCode: string;
  leaveType: string;
  startDate: string;
  endDate: string;
}

export interface AdminBirthdayEntry {
  employeeName: string;
  employeeCode: string;
  costCenterName: string | null;
  countryCode: string;
}

export interface AdminLeaveCalendarDto {
  /** Map of date string (YYYY-MM-DD) to array of leave entries */
  byDate: Record<string, AdminLeaveCalendarEntry[]>;
  /** Map of date string (YYYY-MM-DD) to array of birthday entries */
  birthdays: Record<string, AdminBirthdayEntry[]>;
}

// ─── Query validation ─────────────────────────────────────────────────────────

const querySchema = z
  .object({
    window: z.enum(['week', 'month', 'year']).default('month'),
    country: z.string().max(10).optional(),
    costCenter: z.string().max(100).optional(),
  })
  .strict();

// ─── Controller ───────────────────────────────────────────────────────────────

function dateKeysInRange(
  startDate: Date,
  endDate: Date,
  monthStart: Date,
  monthEnd: Date,
): string[] {
  const keys: string[] = [];
  const start = new Date(Math.max(startDate.getTime(), monthStart.getTime()));
  const end = new Date(Math.min(endDate.getTime(), monthEnd.getTime()));
  const cur = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()));
  const stop = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()));
  while (cur <= stop) {
    keys.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return keys;
}

@ApiTags('admin/leave')
@ApiBearerAuth()
@Controller('admin/leave')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('hr', 'system_admin')
export class LeaveDashboardController {
  private readonly logger = new Logger(LeaveDashboardController.name);

  constructor(@Inject(DB) private readonly db: Db) {}

  @Get('dashboard')
  async dashboard(@Query() rawQuery: Record<string, string>): Promise<LeaveDashboardDto> {
    const query = querySchema.parse(rawQuery);
    return this.dashboardData(query);
  }

  @Get('dashboard/export.csv')
  async exportCsv(
    @Query() rawQuery: Record<string, string>,
    @Req() req: AuthedRequest,
    @Res() res: Response,
  ): Promise<void> {
    const query = querySchema.parse(rawQuery);
    const { buckets } = await this.dashboardData(query);
    const csv = buildLeaveDashboardCsv(buckets);
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const windowPart = sanitiseFilename(query.window);
    const filename = `leave-dashboard-${windowPart}-${today}.csv`;
    this.logger.log(
      JSON.stringify({
        event: 'admin_export',
        resource: 'leave-dashboard',
        actorId: req.user.id,
        format: 'csv',
      }),
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  }

  @Get('calendar')
  async calendar(@Query() rawQuery: Record<string, string>): Promise<AdminLeaveCalendarDto> {
    const year = Number(rawQuery.year);
    const month = Number(rawQuery.month);
    if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
      return { byDate: {}, birthdays: {} };
    }

    const monthStart = new Date(Date.UTC(year, month - 1, 1));
    const monthEnd = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999));
    const whereConditions = [
      eq(leaveRequests.status, 'approved'),
      lte(leaveRequests.startDate, monthEnd),
      gte(leaveRequests.endDate, monthStart),
    ];
    if (rawQuery.country) whereConditions.push(eq(employees.countryCode, rawQuery.country));
    if (rawQuery.costCenter) whereConditions.push(eq(costCenters.name, rawQuery.costCenter));

    const rows = await this.db
      .select({
        employeeName: employees.fullName,
        employeeCode: employees.employeeCode,
        costCenterName: costCenters.name,
        countryCode: employees.countryCode,
        leaveType: leaveRequests.leaveType,
        startDate: leaveRequests.startDate,
        endDate: leaveRequests.endDate,
      })
      .from(leaveRequests)
      .innerJoin(employees, eq(employees.id, leaveRequests.employeeId))
      .leftJoin(costCenters, eq(costCenters.id, employees.costCenterId))
      .where(and(...whereConditions))
      .orderBy(employees.fullName, leaveRequests.startDate);

    const byDate: Record<string, AdminLeaveCalendarEntry[]> = {};
    for (const row of rows) {
      for (const dateKey of dateKeysInRange(row.startDate, row.endDate, monthStart, monthEnd)) {
        byDate[dateKey] ??= [];
        byDate[dateKey].push({
          employeeName: row.employeeName,
          employeeCode: row.employeeCode,
          costCenterName: row.costCenterName ?? null,
          countryCode: row.countryCode,
          leaveType: row.leaveType,
          startDate: row.startDate.toISOString(),
          endDate: row.endDate.toISOString(),
        });
      }
    }

    // ── Birthdays in this month ─────────────────────────────────────────────
    // DOB is encrypted at rest (HR-42); the calendar reads the non-PII
    // birthMonth/birthDay columns derived on write, never the encrypted year.
    const bdayConditions = [
      eq(employees.active, true),
      isNotNull(employees.birthDay),
      eq(employees.birthMonth, month),
    ];
    if (rawQuery.country) bdayConditions.push(eq(employees.countryCode, rawQuery.country));
    if (rawQuery.costCenter) bdayConditions.push(eq(costCenters.name, rawQuery.costCenter));

    const bdayRows = await this.db
      .select({
        employeeName: employees.fullName,
        employeeCode: employees.employeeCode,
        costCenterName: costCenters.name,
        countryCode: employees.countryCode,
        birthDay: employees.birthDay,
      })
      .from(employees)
      .leftJoin(costCenters, eq(costCenters.id, employees.costCenterId))
      .where(and(...bdayConditions))
      .orderBy(employees.birthDay, employees.fullName);

    const birthdays: Record<string, AdminBirthdayEntry[]> = {};
    for (const row of bdayRows) {
      if (row.birthDay === null) continue; // guaranteed by isNotNull filter; narrows the type
      const dateKey = `${year}-${String(month).padStart(2, '0')}-${String(row.birthDay).padStart(2, '0')}`;
      birthdays[dateKey] ??= [];
      birthdays[dateKey].push({
        employeeName: row.employeeName,
        employeeCode: row.employeeCode,
        costCenterName: row.costCenterName ?? null,
        countryCode: row.countryCode,
      });
    }

    return { byDate, birthdays };
  }

  @Get('dashboard/export.xlsx')
  async exportXlsx(
    @Query() rawQuery: Record<string, string>,
    @Req() req: AuthedRequest,
    @Res() res: Response,
  ): Promise<void> {
    const query = querySchema.parse(rawQuery);
    const { buckets } = await this.dashboardData(query);
    const headers = ['Period', 'Approved', 'Pending', 'Rejected'];
    const rows = buckets.map((b) => [b.period, b.approved, b.pending, b.rejected] as const);
    const xlsxBuffer = buildXlsx(headers, rows, 'Leave Dashboard');
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const windowPart = sanitiseFilename(query.window);
    const filename = `leave-dashboard-${windowPart}-${today}.xlsx`;
    this.logger.log(
      JSON.stringify({
        event: 'admin_export',
        resource: 'leave-dashboard',
        actorId: req.user.id,
        format: 'xlsx',
      }),
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(xlsxBuffer);
  }

  // ─── Shared data fetcher ──────────────────────────────────────────────────

  private async dashboardData(
    query: ReturnType<typeof querySchema.parse>,
  ): Promise<LeaveDashboardDto> {
    const { since, periodSql } = buildWindowBounds(query.window);
    const whereConditions: ReturnType<typeof gte>[] = [gte(leaveRequests.submittedAt, since)];
    const needsEmployeeJoin = Boolean(query.country || query.costCenter);

    type BucketRow = { period: string; status: string; cnt: number };
    let bucketRows: BucketRow[];

    if (needsEmployeeJoin) {
      const extraConditions = [...whereConditions];
      if (query.country) extraConditions.push(eq(employees.countryCode, query.country));
      if (query.costCenter) extraConditions.push(eq(costCenters.name, query.costCenter));
      bucketRows = (await this.db
        .select({
          period: sql<string>`${periodSql}`,
          status: leaveRequests.status,
          cnt: sql<number>`cast(count(*) as integer)`,
        })
        .from(leaveRequests)
        .innerJoin(employees, eq(employees.id, leaveRequests.employeeId))
        .leftJoin(costCenters, eq(costCenters.id, employees.costCenterId))
        .where(and(...extraConditions))
        .groupBy(sql`${periodSql}`, leaveRequests.status)
        .orderBy(sql`${periodSql}`)) as unknown as BucketRow[];
    } else {
      bucketRows = (await this.db
        .select({
          period: sql<string>`${periodSql}`,
          status: leaveRequests.status,
          cnt: sql<number>`cast(count(*) as integer)`,
        })
        .from(leaveRequests)
        .where(and(...whereConditions))
        .groupBy(sql`${periodSql}`, leaveRequests.status)
        .orderBy(sql`${periodSql}`)) as unknown as BucketRow[];
    }

    const bucketMap = new Map<string, LeaveBarBucket>();
    for (const row of bucketRows) {
      const period = row.period ?? '';
      if (!bucketMap.has(period)) {
        bucketMap.set(period, { period, approved: 0, pending: 0, rejected: 0 });
      }
      const bucket = bucketMap.get(period)!;
      const cnt = Number(row.cnt);
      if (row.status === 'approved') bucket.approved += cnt;
      else if (row.status === 'pending') bucket.pending += cnt;
      else if (row.status === 'rejected') bucket.rejected += cnt;
    }

    const buckets = Array.from(bucketMap.values()).sort((a, b) => a.period.localeCompare(b.period));
    const [pendingRow] = await this.db
      .select({ n: count() })
      .from(leaveRequests)
      .where(eq(leaveRequests.status, 'pending'));
    return { buckets, pendingCount: pendingRow?.n ?? 0, avgApprovalHours: null };
  }
}
