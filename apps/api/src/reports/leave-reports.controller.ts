/**
 * Admin leave report controller (HR-11 + HR-13).
 *
 * Six endpoints:
 *   GET /admin/reports/leave                       — leave requests JSON
 *   GET /admin/reports/leave/export.csv            — leave requests CSV
 *   GET /admin/reports/leave/export.xlsx           — leave requests Excel (HR-13 US-6)
 *   GET /admin/reports/leave-balance               — balance snapshot JSON
 *   GET /admin/reports/leave-balance/export.csv    — balance snapshot CSV
 *   GET /admin/reports/leave-balance/export.xlsx   — balance snapshot Excel (HR-13 US-6)
 *
 * Auth: JwtAuthGuard + RolesGuard('hr', 'system_admin') + RoutePermissionGuard
 */
import {
  Controller,
  Get,
  Logger,
  Query,
  Req,
  Res,
  UseGuards,
  BadRequestException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { HttpStatus } from '@nestjs/common';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';
import { LeaveReportService } from '@/reports/leave-report.service';
import { LeaveBalanceReportService } from '@/reports/leave-balance-report.service';
import { StructuredHttpException } from '@/common/errors/structured-http.exception';
import { LEAVE_ERROR_CODES } from '@/common/errors/leave-error-codes';
import { buildXlsx } from '@/common/xlsx-builder';

interface AuthedRequest extends Request {
  user: { id: string; email: string; role: string };
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VALID_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'] as const;

/** Strip everything outside safe filename characters to prevent header injection. */
export function sanitiseFilenameFragment(value: string): string {
  return value.replace(/[^A-Za-z0-9_\-.]/g, '');
}

function assertDate(value: string | undefined, field: string): void {
  if (value !== undefined && !DATE_RE.test(value)) {
    throw new BadRequestException(`${field} must be YYYY-MM-DD`);
  }
}

function assertDateRange(startDate: string | undefined, endDate: string | undefined): void {
  if (startDate !== undefined && endDate !== undefined && startDate > endDate) {
    throw new StructuredHttpException({
      status: HttpStatus.BAD_REQUEST,
      error: 'Bad Request',
      message: 'endDate must be on or after startDate',
      code: LEAVE_ERROR_CODES.REPORT_DATE_RANGE_INVALID,
      field: 'endDate',
    });
  }
}

class LeaveReportQueryDto {
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  startDate?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  endDate?: string;

  @IsOptional()
  @IsString()
  leaveType?: string;

  @IsOptional()
  @IsString()
  @IsIn(VALID_STATUSES)
  status?: string;

  @IsOptional()
  @IsString()
  country?: string;

  @IsOptional()
  @IsString()
  employeeId?: string;
}

class LeaveBalanceQueryDto {
  @IsOptional()
  @IsInt()
  @Min(2020)
  @Max(2100)
  @Type(() => Number)
  year?: number;

  @IsOptional()
  @IsString()
  leaveType?: string;

  @IsOptional()
  @IsString()
  country?: string;

  @IsOptional()
  @IsString()
  employeeId?: string;
}

@ApiTags('admin/reports/leave')
@ApiBearerAuth()
@RequiresRoute('admin.reports')
@Controller('admin/reports')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
@Roles('hr', 'system_admin', 'finance')
export class LeaveReportsController {
  private readonly logger = new Logger(LeaveReportsController.name);

  constructor(
    private readonly leaveReport: LeaveReportService,
    private readonly balanceReport: LeaveBalanceReportService,
  ) {}

  /** Leave requests with filters. Returns up to 5 000 rows + hasMore flag. */
  @Get('leave')
  async leaveRequests(@Query() query: LeaveReportQueryDto) {
    assertDate(query.startDate, 'startDate');
    assertDate(query.endDate, 'endDate');
    assertDateRange(query.startDate, query.endDate);
    return this.leaveReport.query({
      startDate: query.startDate,
      endDate: query.endDate,
      leaveType: query.leaveType,
      status: query.status,
      countryCode: query.country,
      employeeId: query.employeeId,
    });
  }

  /** CSV export of leave requests. */
  @Get('leave/export.csv')
  async leaveRequestsCsv(@Query() query: LeaveReportQueryDto, @Res() res: Response): Promise<void> {
    assertDate(query.startDate, 'startDate');
    assertDate(query.endDate, 'endDate');
    assertDateRange(query.startDate, query.endDate);
    const result = await this.leaveReport.query({
      startDate: query.startDate,
      endDate: query.endDate,
      leaveType: query.leaveType,
      status: query.status,
      countryCode: query.country,
      employeeId: query.employeeId,
    });
    const csv = this.leaveReport.buildCsv(result.rows);
    const from = sanitiseFilenameFragment(query.startDate ?? 'all');
    const to = sanitiseFilenameFragment(query.endDate ?? 'all');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="leave-report-${from}-${to}.csv"`);
    res.send(csv);
  }

  /** Excel export of leave requests (HR-13 US-6). */
  @Get('leave/export.xlsx')
  async leaveRequestsXlsx(
    @Query() query: LeaveReportQueryDto,
    @Req() req: AuthedRequest,
    @Res() res: Response,
  ): Promise<void> {
    assertDate(query.startDate, 'startDate');
    assertDate(query.endDate, 'endDate');
    assertDateRange(query.startDate, query.endDate);
    this.logger.log(
      JSON.stringify({
        event: 'admin_export',
        resource: 'admin_leave_requests_xlsx',
        actorId: req.user.id,
        format: 'xlsx',
        startDate: query.startDate,
        endDate: query.endDate,
        country: query.country,
        leaveType: query.leaveType,
        status: query.status,
        employeeId: query.employeeId,
      }),
    );
    const result = await this.leaveReport.query({
      startDate: query.startDate,
      endDate: query.endDate,
      leaveType: query.leaveType,
      status: query.status,
      countryCode: query.country,
      employeeId: query.employeeId,
    });
    const headers = [
      'Code',
      'Name',
      'Country',
      'Cost Center',
      'Leave Type',
      'Start',
      'End',
      'Portions',
      'Days',
      'Status',
      'Submitted',
    ];
    const dataRows = result.rows.map(
      (r) =>
        [
          r.employeeCode,
          r.fullName,
          r.country,
          r.costCenter ?? '',
          r.leaveType,
          r.startDate,
          r.endDate,
          r.dayPortionSummary,
          r.days,
          r.status,
          r.submittedAt,
        ] as const,
    );
    const xlsxBuffer = buildXlsx(headers, dataRows, 'Leave Report');
    const from = sanitiseFilenameFragment(query.startDate ?? 'all');
    const to = sanitiseFilenameFragment(query.endDate ?? 'all');
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="leave-report-${from}-${to}.xlsx"`);
    res.send(xlsxBuffer);
  }

  /** Leave balance snapshot per employee × leaveType for a given year. */
  @Get('leave-balance')
  async leaveBalance(@Query() query: LeaveBalanceQueryDto) {
    return this.balanceReport.query({
      year: query.year,
      leaveType: query.leaveType,
      countryCode: query.country,
      employeeId: query.employeeId,
    });
  }

  /** CSV export of leave balance snapshot. */
  @Get('leave-balance/export.csv')
  async leaveBalanceCsv(@Query() query: LeaveBalanceQueryDto, @Res() res: Response): Promise<void> {
    const result = await this.balanceReport.query({
      year: query.year,
      leaveType: query.leaveType,
      countryCode: query.country,
      employeeId: query.employeeId,
    });
    const csv = this.balanceReport.buildCsv(result.rows);
    const year = query.year ?? new Date().getUTCFullYear();
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="leave-balance-report-${year}.csv"`);
    res.send(csv);
  }

  /** Excel export of leave balance snapshot (HR-13 US-6). */
  @Get('leave-balance/export.xlsx')
  async leaveBalanceXlsx(
    @Query() query: LeaveBalanceQueryDto,
    @Req() req: AuthedRequest,
    @Res() res: Response,
  ): Promise<void> {
    this.logger.log(
      JSON.stringify({
        event: 'admin_export',
        resource: 'admin_leave_balance_xlsx',
        actorId: req.user.id,
        format: 'xlsx',
        year: query.year,
        country: query.country,
        leaveType: query.leaveType,
        employeeId: query.employeeId,
      }),
    );
    const result = await this.balanceReport.query({
      year: query.year,
      leaveType: query.leaveType,
      countryCode: query.country,
      employeeId: query.employeeId,
    });
    const headers = [
      'Code',
      'Name',
      'Country',
      'Cost Center',
      'Year',
      'Leave Type',
      'Accrued',
      'Carried In',
      'Used',
      'Available',
    ];
    const dataRows = result.rows.map(
      (r) =>
        [
          r.employeeCode,
          r.fullName,
          r.country,
          r.costCenter ?? '',
          r.year,
          r.leaveType,
          r.accrued,
          r.carriedIn,
          r.used,
          r.available,
        ] as const,
    );
    const xlsxBuffer = buildXlsx(headers, dataRows, 'Leave Balance');
    const year = query.year ?? new Date().getUTCFullYear();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="leave-balance-report-${year}.xlsx"`,
    );
    res.send(xlsxBuffer);
  }
}
