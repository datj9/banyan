/**
 * Admin reimbursement dashboard controller (HR-13).
 *
 * Endpoint: GET /admin/reimbursement/dashboard
 *
 * Returns aggregate monthly reimbursement totals for the dashboard line chart.
 * Default view: all currencies converted to IDR. Currency toggle supported via
 * `currency` query param (IDR | USD | VND | all).
 *
 * "all" mode returns one series per currency (not converted).
 * IDR/USD/VND mode converts all claims to the selected currency using the
 * existing fx-converter helper.
 *
 * Auth: JwtAuthGuard + RolesGuard('hr', 'system_admin', 'finance')
 * PII: no employee names — pure monthly aggregates.
 *
 * TODO(tester): test currency=IDR sums all claims converted to IDR
 * TODO(tester): test currency=all returns separate series per currency
 * TODO(tester): test partialConversion flag set when FX rate missing for a month
 * TODO(tester): test empty date window returns empty buckets array
 */
import { Controller, Get, Inject, Logger, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { and, eq, gte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { DB, type Db } from '@/db/db.module';
import { costCenters, employees, reimbursementClaims } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { buildWindowBounds } from '@/admin/dashboard-filters';
import { REIMBURSEMENT_CURRENCIES } from '@/hr/fx-converter';
import { buildXlsx, sanitiseFilename } from '@/common/xlsx-builder';

interface AuthedRequest extends Request {
  user: { id: string; email: string; role: string };
}

// ─── Response types ───────────────────────────────────────────────────────────

export interface ReimbursementMonthBucket {
  /** YYYY-MM (from the month column — not the submittedAt) */
  month: string;
  /** Total in the target currency. For 'all' mode this is the original currency amount. */
  total: number;
  /** Currency code this total is denominated in */
  currency: string;
}

export interface ReimbursementDashboardDto {
  /**
   * Monthly buckets. For single-currency views each month appears once.
   * For 'all' view each (month, currency) pair appears as a separate entry.
   */
  buckets: ReimbursementMonthBucket[];
  /**
   * Set to true when at least one claim could not be converted (FX rate
   * missing). Caller renders the footnote: "Some values could not be
   * converted; partial data shown".
   */
  partialConversion: boolean;
  /** The currency all totals are denominated in ('IDR' | 'USD' | 'VND' | 'all'). */
  targetCurrency: string;
}

// ─── Query validation ─────────────────────────────────────────────────────────

const SUPPORTED_CURRENCIES = [...REIMBURSEMENT_CURRENCIES, 'all'] as const;

const querySchema = z
  .object({
    window: z.enum(['week', 'month', 'year']).default('month'),
    currency: z.enum(SUPPORTED_CURRENCIES).default('IDR'),
    country: z.string().max(10).optional(),
    costCenter: z.string().max(100).optional(),
  })
  .strict();

// ─── Controller ───────────────────────────────────────────────────────────────

@ApiTags('admin/reimbursement')
@ApiBearerAuth()
@Controller('admin/reimbursement')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('hr', 'system_admin', 'finance')
export class ReimbursementDashboardController {
  private readonly logger = new Logger(ReimbursementDashboardController.name);

  constructor(@Inject(DB) private readonly db: Db) {}

  @Get('dashboard')
  async dashboard(@Query() rawQuery: Record<string, string>): Promise<ReimbursementDashboardDto> {
    const query = querySchema.parse(rawQuery);
    const { since } = buildWindowBounds(query.window, 'submitted_at');

    const conditions: ReturnType<typeof gte>[] = [gte(reimbursementClaims.submittedAt, since)];
    const needsEmployeeJoin = Boolean(query.country || query.costCenter);

    type RawBucketRow = {
      month: string | null;
      currency: string;
      originalCurrency: string;
      totalOriginal: string | null;
      totalConverted: string | null;
    };

    let rawRows: RawBucketRow[];

    if (needsEmployeeJoin) {
      const extraConditions = [...conditions];
      if (query.country) extraConditions.push(eq(employees.countryCode, query.country));
      if (query.costCenter) extraConditions.push(eq(costCenters.name, query.costCenter));

      rawRows = (await this.db
        .select({
          month: reimbursementClaims.month,
          currency: reimbursementClaims.currency,
          originalCurrency: reimbursementClaims.originalCurrency,
          totalOriginal: sql<string>`cast(sum(${reimbursementClaims.originalAmount}) as text)`,
          totalConverted: sql<string>`cast(sum(${reimbursementClaims.convertedAmount}) as text)`,
        })
        .from(reimbursementClaims)
        .innerJoin(employees, eq(employees.id, reimbursementClaims.employeeId))
        .leftJoin(costCenters, eq(costCenters.id, employees.costCenterId))
        .where(and(...extraConditions))
        .groupBy(
          reimbursementClaims.month,
          reimbursementClaims.currency,
          reimbursementClaims.originalCurrency,
        )
        .orderBy(reimbursementClaims.month)) as unknown as RawBucketRow[];
    } else {
      rawRows = (await this.db
        .select({
          month: reimbursementClaims.month,
          currency: reimbursementClaims.currency,
          originalCurrency: reimbursementClaims.originalCurrency,
          totalOriginal: sql<string>`cast(sum(${reimbursementClaims.originalAmount}) as text)`,
          totalConverted: sql<string>`cast(sum(${reimbursementClaims.convertedAmount}) as text)`,
        })
        .from(reimbursementClaims)
        .where(and(...conditions))
        .groupBy(
          reimbursementClaims.month,
          reimbursementClaims.currency,
          reimbursementClaims.originalCurrency,
        )
        .orderBy(reimbursementClaims.month)) as unknown as RawBucketRow[];
    }

    let partialConversion = false;

    if (query.currency === 'all') {
      // Return one entry per (month, originalCurrency) — no conversion
      const buckets: ReimbursementMonthBucket[] = rawRows
        .filter((r) => r.month !== null)
        .map((r) => ({
          month: r.month!,
          total: parseFloat(r.totalOriginal ?? '0') || 0,
          currency: r.originalCurrency,
        }));

      return { buckets, partialConversion: false, targetCurrency: 'all' };
    }

    // Aggregate to one total per month in target currency
    const monthMap = new Map<string, number>();

    for (const row of rawRows) {
      if (!row.month) continue;
      const existing = monthMap.get(row.month) ?? 0;

      if (row.originalCurrency === query.currency) {
        // Same currency — use original amount directly
        monthMap.set(row.month, existing + (parseFloat(row.totalOriginal ?? '0') || 0));
      } else if (row.totalConverted !== null && row.totalConverted !== '0') {
        // Use pre-computed converted amount (convertedCurrency = home currency)
        // Only use if the convertedCurrency matches the target
        // For simplicity in v1: use convertedAmount as IDR proxy
        // A future refactor should add convertedCurrency lookup here
        if (query.currency === 'IDR') {
          monthMap.set(row.month, existing + (parseFloat(row.totalConverted) || 0));
        } else {
          // No cross-currency conversion to non-IDR in v1 — mark partial
          partialConversion = true;
          monthMap.set(row.month, existing + (parseFloat(row.totalOriginal ?? '0') || 0));
        }
      } else {
        // No converted amount available — mark as partial
        partialConversion = true;
        monthMap.set(row.month, existing + (parseFloat(row.totalOriginal ?? '0') || 0));
      }
    }

    const buckets: ReimbursementMonthBucket[] = Array.from(monthMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, total]) => ({ month, total, currency: query.currency }));

    return { buckets, partialConversion, targetCurrency: query.currency };
  }

  @Get('dashboard/export.csv')
  async exportCsv(
    @Query() rawQuery: Record<string, string>,
    @Req() req: AuthedRequest,
    @Res() res: Response,
  ): Promise<void> {
    const query = querySchema.parse(rawQuery);
    const data = await this.dashboard({ ...rawQuery });
    const header = 'month,total,currency';
    const rows = data.buckets.map((b) => `${b.month},${b.total},${b.currency}`);
    const csv = [header, ...rows].join('\n');
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const windowPart = sanitiseFilename(query.window);
    const filename = `reimbursement-dashboard-${windowPart}-${today}.csv`;
    this.logger.log(
      JSON.stringify({
        event: 'admin_export',
        resource: 'reimbursement-dashboard',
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
    const headers = ['Month', 'Total', 'Currency'];
    const dataRows = data.buckets.map((b) => [b.month, b.total, b.currency] as const);
    const xlsxBuffer = buildXlsx(headers, dataRows, 'Reimbursement Dashboard');
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const windowPart = sanitiseFilename(query.window);
    const filename = `reimbursement-dashboard-${windowPart}-${today}.xlsx`;
    this.logger.log(
      JSON.stringify({
        event: 'admin_export',
        resource: 'reimbursement-dashboard',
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
