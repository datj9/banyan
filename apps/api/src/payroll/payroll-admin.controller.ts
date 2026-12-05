import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  Req,
  Inject,
  UseGuards,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import type { Request } from 'express';
import { ApiBearerAuth, ApiTags, ApiProperty } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsIn,
  IsISO8601,
  IsNumber,
  IsUUID,
  Matches,
  Length,
  Min,
  Max,
  ValidateIf,
} from 'class-validator';
import { and, asc, desc, eq } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { payRuns, payslips, payslipLines, employees } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';
import { CRYPTO_PROVIDER, type CryptoProvider } from '@/crypto/crypto.port';
import { PayrollRunner } from '@/payroll/payroll.runner';
import { SalaryAuditService } from '@/payroll/audit.service';
import { auditEvent } from '@/payroll/audit-context';

interface AuthedRequest extends Request {
  user: { id: string; email: string; role: string };
}

const PAY_RUN_STATUSES = ['draft', 'calculated', 'released', 'posted'] as const;

class CreateRunDto {
  @ApiProperty()
  @IsString()
  @Matches(/^[A-Z]{2}$/, { message: 'countryCode must be ISO 3166-1 alpha-2' })
  countryCode!: string;

  @ApiProperty({ description: 'YYYY-MM' })
  @IsString()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  period!: string;

  @ApiProperty({ required: false, description: 'YYYY-MM-DD; defaults to first day of period' })
  @IsOptional()
  @IsISO8601()
  startDate?: string;

  @ApiProperty({ required: false, description: 'YYYY-MM-DD; defaults to last day of period' })
  @IsOptional()
  @IsISO8601()
  endDate?: string;
}

class UpdateRunDatesDto {
  @ApiProperty({ description: 'YYYY-MM-DD' })
  @IsISO8601()
  startDate!: string;

  @ApiProperty({ description: 'YYYY-MM-DD' })
  @IsISO8601()
  endDate!: string;
}

class SetWorkingDaysDto {
  @ApiProperty({ minimum: 0, maximum: 40 })
  @IsNumber()
  @Min(0)
  @Max(40)
  workingDays!: number;
}

const ADJUSTMENT_KINDS = ['earning', 'deduction'] as const;

class CreateAdjustmentDto {
  @ApiProperty()
  @IsUUID()
  employeeId!: string;

  @ApiProperty({ description: 'e.g. "Annual bonus 2026"' })
  @IsString()
  @Length(1, 120)
  label!: string;

  @ApiProperty({ enum: ADJUSTMENT_KINDS })
  @IsIn(ADJUSTMENT_KINDS)
  kind!: (typeof ADJUSTMENT_KINDS)[number];

  @ApiProperty({ minimum: 0.01 })
  @IsNumber()
  @Min(0.01)
  amount!: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @Length(0, 500)
  note?: string | null;
}

class UpdateAdjustmentDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @Length(1, 120)
  label?: string;

  @ApiProperty({ required: false, enum: ADJUSTMENT_KINDS })
  @IsOptional()
  @IsIn(ADJUSTMENT_KINDS)
  kind?: (typeof ADJUSTMENT_KINDS)[number];

  @ApiProperty({ required: false, minimum: 0.01 })
  @IsOptional()
  @IsNumber()
  @Min(0.01)
  amount?: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @Length(0, 500)
  note?: string | null;
}

@ApiTags('payroll/admin')
@ApiBearerAuth()
@RequiresRoute('admin.payroll.runs')
@Controller('payroll/admin')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
@Roles('hr', 'system_admin')
export class PayrollAdminController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CRYPTO_PROVIDER) private readonly crypto: CryptoProvider,
    private readonly runner: PayrollRunner,
    // Required (HR-42): admin reads of per-employee payroll totals must always be auditable.
    private readonly audit: SalaryAuditService,
  ) {}

  @Post('runs')
  async createRun(@Req() req: AuthedRequest, @Body() dto: CreateRunDto) {
    return this.runner.createDraft({
      countryCode: dto.countryCode,
      period: dto.period,
      startDate: dto.startDate,
      endDate: dto.endDate,
      createdBy: req.user.id,
    });
  }

  @Patch('runs/:id/dates')
  async updateDates(@Param('id') id: string, @Body() dto: UpdateRunDatesDto) {
    return this.runner.updateDraftDates(id, dto.startDate, dto.endDate);
  }

  // ─── Working-days preview & override ────────────────────────────────────

  @Post('runs/:id/preview')
  async preview(@Param('id') id: string) {
    return this.runner.previewEmployeeInputs(id);
  }

  @Get('runs/:id/preview')
  async listPreview(@Param('id') id: string) {
    return this.runner.listEmployeeInputs(id);
  }

  @Patch('runs/:id/working-days/:employeeId')
  async setWorkingDays(
    @Param('id') id: string,
    @Param('employeeId') employeeId: string,
    @Body() dto: SetWorkingDaysDto,
  ) {
    return this.runner.setEmployeeWorkingDays(id, employeeId, dto.workingDays);
  }

  // ─── Per-run adjustments (one-off bonuses / deductions) ────────────────

  @Get('runs/:id/adjustments')
  async listAdjustments(@Param('id') id: string) {
    return this.runner.listAdjustments(id);
  }

  @Post('runs/:id/adjustments')
  async createAdjustment(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() dto: CreateAdjustmentDto,
  ) {
    return this.runner.addAdjustment({
      payRunId: id,
      employeeId: dto.employeeId,
      label: dto.label,
      kind: dto.kind,
      amount: dto.amount,
      note: dto.note ?? null,
      createdBy: req.user.id,
    });
  }

  @Patch('runs/:id/adjustments/:adjId')
  async patchAdjustment(
    @Param('id') id: string,
    @Param('adjId') adjId: string,
    @Body() dto: UpdateAdjustmentDto,
  ) {
    return this.runner.updateAdjustment(id, adjId, dto);
  }

  @Delete('runs/:id/adjustments/:adjId')
  async removeAdjustment(@Param('id') id: string, @Param('adjId') adjId: string) {
    return this.runner.deleteAdjustment(id, adjId);
  }

  @Post('runs/:id/calculate')
  async calculate(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.runner.calculate(id, req.user.id);
  }

  @Post('runs/:id/release')
  async release(@Req() req: AuthedRequest, @Param('id') id: string) {
    await this.runner.release(id, req.user.id);
    return { ok: true };
  }

  @Post('runs/:id/post')
  async post(@Param('id') id: string) {
    await this.runner.markPosted(id);
    return { ok: true };
  }

  /** Reset a calculated run back to draft so it can be recalculated. */
  @Post('runs/:id/reset')
  async reset(@Param('id') id: string) {
    const [run] = await this.db
      .select({ id: payRuns.id, status: payRuns.status })
      .from(payRuns)
      .where(eq(payRuns.id, id))
      .limit(1);
    if (!run) throw new NotFoundException('pay run not found');
    if (run.status !== 'calculated') {
      throw new BadRequestException(
        `pay run must be in 'calculated' to reset (current: '${run.status}')`,
      );
    }
    await this.db
      .update(payRuns)
      .set({ status: 'draft', calculatedAt: null })
      .where(eq(payRuns.id, id));
    return { ok: true };
  }

  @Get('runs')
  async list(
    @Req() req: AuthedRequest,
    @Query('country') country?: string,
    @Query('status') status?: string,
  ) {
    if (status && !PAY_RUN_STATUSES.includes(status as (typeof PAY_RUN_STATUSES)[number])) {
      throw new BadRequestException(`status must be one of ${PAY_RUN_STATUSES.join(', ')}`);
    }

    // Fail-closed: the run list exposes aggregate payslip totals per run.
    await this.audit.record(
      auditEvent(req, {
        employeeId: '*',
        category: 'payslip_totals',
        fieldName: 'pay_run',
        action: 'read',
        reasonCode: 'pay_run_list',
      }),
    );

    const conds = [];
    if (country) conds.push(eq(payRuns.countryCode, country));
    if (status) conds.push(eq(payRuns.status, status));
    const where = conds.length === 0 ? undefined : conds.length === 1 ? conds[0] : and(...conds);

    const baseQuery = this.db.select().from(payRuns).orderBy(desc(payRuns.createdAt));
    const rows = where ? await baseQuery.where(where) : await baseQuery;
    return { runs: rows };
  }

  @Get('runs/:id')
  async detail(@Req() req: AuthedRequest, @Param('id') id: string) {
    const [run] = await this.db.select().from(payRuns).where(eq(payRuns.id, id)).limit(1);
    if (!run) throw new NotFoundException(`pay run ${id} not found`);

    // Fail-closed: this exposes per-employee gross/net for every payslip in the run.
    await this.audit.record(
      auditEvent(req, {
        employeeId: '*',
        category: 'payslip_totals',
        fieldName: 'pay_run',
        action: 'read',
        reasonCode: `pay_run_detail_${id}`,
      }),
    );

    const slipRows = await this.db
      .select({
        id: payslips.id,
        employeeId: payslips.employeeId,
        employeeName: employees.fullName,
        currency: payslips.currency,
        grossEncrypted: payslips.grossEncrypted,
        totalDeductionsEncrypted: payslips.totalDeductionsEncrypted,
        totalEmployerCostEncrypted: payslips.totalEmployerCostEncrypted,
        netPayEncrypted: payslips.netPayEncrypted,
        keyId: payslips.keyId,
      })
      .from(payslips)
      .innerJoin(employees, eq(employees.id, payslips.employeeId))
      .where(eq(payslips.payRunId, id))
      .orderBy(asc(employees.fullName));

    const slips = await Promise.all(slipRows.map((row) => this.decryptSlipTotals(row)));
    return { run, payslips: slips };
  }

  /** Decrypts the four payslip-total ciphertexts back into the numeric response shape. */
  private async decryptSlipTotals<
    T extends {
      grossEncrypted: string;
      totalDeductionsEncrypted: string;
      totalEmployerCostEncrypted: string;
      netPayEncrypted: string;
      keyId: string;
    },
  >(
    row: T,
  ): Promise<
    Omit<
      T,
      | 'grossEncrypted'
      | 'totalDeductionsEncrypted'
      | 'totalEmployerCostEncrypted'
      | 'netPayEncrypted'
      | 'keyId'
    > & { gross: number; totalDeductions: number; totalEmployerCost: number; netPay: number }
  > {
    const {
      grossEncrypted,
      totalDeductionsEncrypted,
      totalEmployerCostEncrypted,
      netPayEncrypted,
      keyId,
      ...rest
    } = row;
    const [gross, totalDeductions, totalEmployerCost, netPay] = await Promise.all([
      this.crypto.decryptNumber('payslip', grossEncrypted, keyId),
      this.crypto.decryptNumber('payslip', totalDeductionsEncrypted, keyId),
      this.crypto.decryptNumber('payslip', totalEmployerCostEncrypted, keyId),
      this.crypto.decryptNumber('payslip', netPayEncrypted, keyId),
    ]);
    return { ...rest, gross, totalDeductions, totalEmployerCost, netPay };
  }

  @Get('runs/:id/payslips/:employeeId')
  async payslipDetail(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Param('employeeId') employeeId: string,
  ) {
    await this.audit.record(
      auditEvent(req, {
        employeeId,
        category: 'payslip_totals',
        fieldName: 'payslip',
        action: 'admin_view',
        reasonCode: `admin_review_${id}`,
      }),
    );

    const [slipRow] = await this.db
      .select({
        id: payslips.id,
        payRunId: payslips.payRunId,
        employeeId: payslips.employeeId,
        employeeName: employees.fullName,
        currency: payslips.currency,
        grossEncrypted: payslips.grossEncrypted,
        totalDeductionsEncrypted: payslips.totalDeductionsEncrypted,
        totalEmployerCostEncrypted: payslips.totalEmployerCostEncrypted,
        netPayEncrypted: payslips.netPayEncrypted,
        keyId: payslips.keyId,
      })
      .from(payslips)
      .innerJoin(employees, eq(employees.id, payslips.employeeId))
      .where(and(eq(payslips.payRunId, id), eq(payslips.employeeId, employeeId)))
      .limit(1);
    if (!slipRow) throw new NotFoundException('payslip not found for this employee in this run');

    const slip = await this.decryptSlipTotals(slipRow);

    const lineRows = await this.db
      .select({
        id: payslipLines.id,
        componentCode: payslipLines.componentCode,
        kind: payslipLines.kind,
        amountEncrypted: payslipLines.amountEncrypted,
        formulaSnapshot: payslipLines.formulaSnapshot,
        keyId: payslipLines.keyId,
        displayOrder: payslipLines.displayOrder,
      })
      .from(payslipLines)
      .where(eq(payslipLines.payslipId, slipRow.id))
      .orderBy(asc(payslipLines.displayOrder));

    // Decrypt the line amount; inputsSnapshot (salary-derived PII) is left out
    // of the response entirely — no consumer reads it on this surface.
    const lines = await Promise.all(
      lineRows.map(async ({ amountEncrypted, keyId, ...rest }) => ({
        ...rest,
        amount: await this.crypto.decryptNumber('payslip', amountEncrypted, keyId),
      })),
    );

    return { payslip: slip, lines };
  }
}
