import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';
import { AggregateService, type ClaimAggregation } from '@/reports/aggregate.service';
import { AiSummaryService } from '@/reports/ai-summary.service';
import { SheetsExportService } from '@/reports/sheets-export.service';
import { PdfBundleService } from '@/reports/pdf-bundle.service';
import { buildXlsx } from '@/common/xlsx-builder';

const MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;
const YEAR_REGEX = /^\d{4}$/;

class SheetsExportDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  spreadsheetId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(4_096)
  accessToken?: string;
}

function assertMonth(month: string | undefined): asserts month is string {
  if (!month || !MONTH_REGEX.test(month)) {
    throw new BadRequestException('month must be YYYY-MM');
  }
}

function assertYear(year: string | undefined): asserts year is string {
  if (!year || !YEAR_REGEX.test(year)) {
    throw new BadRequestException('year must be YYYY');
  }
}

@ApiTags('reports')
@ApiBearerAuth()
@RequiresRoute('admin.reports')
@Controller('reports')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
export class ReportsController {
  constructor(
    private readonly agg: AggregateService,
    private readonly summary: AiSummaryService,
    private readonly sheets: SheetsExportService,
    private readonly pdf: PdfBundleService,
  ) {}

  /** Resolve the aggregation based on mode/period params. */
  private async resolveAggregation(
    month: string,
    mode?: string,
    year?: string,
    costCenter?: string,
  ): Promise<ClaimAggregation> {
    if (mode === 'yearly') {
      assertYear(year);
      return this.agg.yearly(year, costCenter);
    }
    assertMonth(month);
    return this.agg.monthly(month, costCenter);
  }

  @Get(':month/aggregation')
  @Roles('hr', 'system_admin')
  async aggregation(
    @Param('month') month: string,
    @Query('mode') mode?: string,
    @Query('year') year?: string,
    @Query('costCenter') costCenter?: string,
  ) {
    return this.resolveAggregation(month, mode, year, costCenter);
  }

  @Post(':month/summary')
  @Roles('hr', 'system_admin')
  async summarise(@Param('month') month: string, @Query('costCenter') costCenter?: string) {
    assertMonth(month);
    const data = await this.agg.monthly(month, costCenter);
    const text = await this.summary.monthlySummary(data);
    return { month, summary: text, totalClaims: data.totalAllCount };
  }

  // CSV export. Always available — Sheets export requires an OAuth token and
  // is exposed under /sheets when the env is configured.
  @Get(':month/csv')
  @Roles('hr', 'system_admin')
  async csv(
    @Param('month') month: string,
    @Res() res: Response,
    @Query('mode') mode?: string,
    @Query('year') year?: string,
    @Query('costCenter') costCenter?: string,
  ) {
    const data = await this.resolveAggregation(month, mode, year, costCenter);
    const period = mode === 'yearly' ? year! : month;
    const csv = this.sheets.toCsv(this.sheets.toRows(data));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="claims-${period}.csv"`);
    res.send(csv);
  }

  // Excel (.xlsx) export. Same data as /csv — single sheet "Claims".
  @Get(':month/xlsx')
  @Roles('hr', 'system_admin')
  async xlsx(
    @Param('month') month: string,
    @Res() res: Response,
    @Query('mode') mode?: string,
    @Query('year') year?: string,
    @Query('costCenter') costCenter?: string,
  ) {
    const data = await this.resolveAggregation(month, mode, year, costCenter);
    const period = mode === 'yearly' ? year! : month;
    const rows = this.sheets.toRows(data);
    const headers = [
      'Employee',
      'Vendor',
      'Date',
      'Amount',
      'Currency',
      'Category',
      'Status',
      'Payout Amount',
      'Payout Currency',
    ];
    const dataRows = rows.map(
      (r) =>
        [
          r.employee,
          r.vendor,
          r.date,
          r.amount,
          r.currency,
          r.category,
          r.status,
          r.payoutAmount ?? '',
          r.payoutCurrency ?? '',
        ] as const,
    );
    const buffer = buildXlsx(headers, dataRows, 'Claims');
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="claims-${period}.xlsx"`);
    res.send(buffer);
  }

  @Post(':month/sheets')
  @Roles('hr', 'system_admin')
  async sheetsExport(
    @Param('month') month: string,
    @Body() body: SheetsExportDto,
    @Query('costCenter') costCenter?: string,
  ) {
    assertMonth(month);
    const spreadsheetId = body.spreadsheetId ?? process.env.GOOGLE_SHEETS_ID;
    const accessToken = body.accessToken ?? process.env.GOOGLE_SHEETS_ACCESS_TOKEN;
    if (!spreadsheetId || !accessToken) {
      throw new BadRequestException(
        'Sheets export requires spreadsheetId + accessToken (or env GOOGLE_SHEETS_ID + GOOGLE_SHEETS_ACCESS_TOKEN). Use /csv when Sheets is not configured.',
      );
    }
    const data = await this.agg.monthly(month, costCenter);
    await this.sheets.appendToSheet(this.sheets.toRows(data), spreadsheetId, accessToken);
    return { ok: true, rowCount: data.claims.length };
  }

  @Get(':month/pdf')
  @Roles('hr', 'system_admin', 'finance')
  async pdfBundle(
    @Param('month') month: string,
    @Query('employeeId') employeeId: string,
    @Res() res: Response,
  ) {
    assertMonth(month);
    if (!employeeId) throw new BadRequestException('employeeId query param is required');
    const bytes = await this.pdf.build(employeeId, month);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="proof-${employeeId}-${month}.pdf"`);
    res.end(Buffer.from(bytes));
  }
}
