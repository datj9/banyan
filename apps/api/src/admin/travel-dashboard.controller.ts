/**
 * Admin travel dashboard controller (HR-13).
 *
 * Endpoint: GET /admin/travel/dashboard
 *
 * Returns aggregate travel request data for the dashboard:
 *   - stacked bar by period (approved/pending/rejected × last N periods)
 *   - KPI: upcoming trips in next 30 days
 *
 * Auth: JwtAuthGuard + RolesGuard('hr', 'system_admin', 'finance')
 * PII: no employee names — pure aggregates only.
 *
 * TODO(tester): test window=year returns monthly buckets
 * TODO(tester): test upcomingTrips counts only approved trips with startDate in next 30d
 * TODO(tester): test empty window returns empty buckets array
 */
import { Controller, Get, Inject, Logger, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { and, count, eq, gte, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { DB, type Db } from '@/db/db.module';
import { businessTravelRequests, costCenters, employees } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { buildWindowBounds } from '@/admin/dashboard-filters';
import { buildXlsx, sanitiseFilename } from '@/common/xlsx-builder';

interface AuthedRequest extends Request {
  user: { id: string; email: string; role: string };
}

const CSV_INJECTION_RE_TRAVEL = /^[=+\-@]/;
function sanitiseCsvCellTravel(value: string): string {
  return CSV_INJECTION_RE_TRAVEL.test(value) ? `'${value}` : value;
}

export function buildTravelDashboardCsv(buckets: TravelBarBucket[]): string {
  const header = 'period,approved,pending,rejected';
  const rows = buckets.map((b) =>
    [sanitiseCsvCellTravel(b.period), b.approved, b.pending, b.rejected].join(','),
  );
  return [header, ...rows].join('\n');
}

// ─── Response types ───────────────────────────────────────────────────────────

export interface TravelBarBucket {
  /** ISO period label: YYYY-MM-DD (week), YYYY-Www (month), YYYY-MM (year) */
  period: string;
  approved: number;
  pending: number;
  rejected: number;
}

export interface TravelDashboardDto {
  buckets: TravelBarBucket[];
  /** Number of approved trips starting in the next 30 days. */
  upcomingTrips: number;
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

@ApiTags('admin/travel')
@ApiBearerAuth()
@Controller('admin/travel')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('hr', 'system_admin', 'finance')
export class TravelDashboardController {
  private readonly logger = new Logger(TravelDashboardController.name);

  constructor(@Inject(DB) private readonly db: Db) {}

  @Get('dashboard')
  async dashboard(@Query() rawQuery: Record<string, string>): Promise<TravelDashboardDto> {
    const query = querySchema.parse(rawQuery);
    const { since, periodSql } = buildWindowBounds(query.window);

    const whereConditions: ReturnType<typeof gte>[] = [
      gte(businessTravelRequests.submittedAt, since),
    ];

    const needsJoins = Boolean(query.country || query.costCenter);

    type BucketRow = { period: string; status: string; cnt: number };
    let bucketRows: BucketRow[];

    if (needsJoins) {
      const extraConditions = [...whereConditions];
      if (query.country) extraConditions.push(eq(employees.countryCode, query.country));
      if (query.costCenter) extraConditions.push(eq(costCenters.name, query.costCenter));

      bucketRows = (await this.db
        .select({
          period: sql<string>`${periodSql}`,
          status: businessTravelRequests.status,
          cnt: sql<number>`cast(count(*) as integer)`,
        })
        .from(businessTravelRequests)
        .innerJoin(employees, eq(employees.id, businessTravelRequests.employeeId))
        .leftJoin(costCenters, eq(costCenters.id, employees.costCenterId))
        .where(and(...extraConditions))
        .groupBy(sql`${periodSql}`, businessTravelRequests.status)
        .orderBy(sql`${periodSql}`)) as unknown as BucketRow[];
    } else {
      bucketRows = (await this.db
        .select({
          period: sql<string>`${periodSql}`,
          status: businessTravelRequests.status,
          cnt: sql<number>`cast(count(*) as integer)`,
        })
        .from(businessTravelRequests)
        .where(and(...whereConditions))
        .groupBy(sql`${periodSql}`, businessTravelRequests.status)
        .orderBy(sql`${periodSql}`)) as unknown as BucketRow[];
    }

    // Accumulate into buckets
    const bucketMap = new Map<string, TravelBarBucket>();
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

    // KPI: upcoming approved trips in next 30 days
    const now = new Date();
    const thirtyDaysLater = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

    const upcomingConditions = [
      eq(businessTravelRequests.status, 'approved'),
      gte(businessTravelRequests.startDate, now),
      lte(businessTravelRequests.startDate, thirtyDaysLater),
    ];

    const [upcomingRow] = await this.db
      .select({ n: count() })
      .from(businessTravelRequests)
      .where(and(...upcomingConditions));

    return {
      buckets,
      upcomingTrips: upcomingRow?.n ?? 0,
    };
  }

  @Get('dashboard/export.csv')
  async exportCsv(
    @Query() rawQuery: Record<string, string>,
    @Req() req: AuthedRequest,
    @Res() res: Response,
  ): Promise<void> {
    const query = querySchema.parse(rawQuery);
    const data = await this.dashboard({ ...rawQuery });
    const csv = buildTravelDashboardCsv(data.buckets);
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const windowPart = sanitiseFilename(query.window);
    const filename = `travel-dashboard-${windowPart}-${today}.csv`;
    this.logger.log(
      JSON.stringify({
        event: 'admin_export',
        resource: 'travel-dashboard',
        actorId: req.user.id,
        format: 'csv',
      }),
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  }

  @Get('dashboard/export.xlsx')
  async exportXlsx(
    @Query() rawQuery: Record<string, string>,
    @Req() req: AuthedRequest,
    @Res() res: Response,
  ): Promise<void> {
    const query = querySchema.parse(rawQuery);
    const data = await this.dashboard({ ...rawQuery });
    const headers = ['Period', 'Approved', 'Pending', 'Rejected'];
    const rows = data.buckets.map((b) => [b.period, b.approved, b.pending, b.rejected] as const);
    const xlsxBuffer = buildXlsx(headers, rows, 'Travel Dashboard');
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const windowPart = sanitiseFilename(query.window);
    const filename = `travel-dashboard-${windowPart}-${today}.xlsx`;
    this.logger.log(
      JSON.stringify({
        event: 'admin_export',
        resource: 'travel-dashboard',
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
}
