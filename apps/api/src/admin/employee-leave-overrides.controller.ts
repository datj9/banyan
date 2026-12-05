import {
  Controller,
  Get,
  Patch,
  Param,
  Body,
  Query,
  UseGuards,
  Inject,
  NotFoundException,
  BadRequestException,
  Req,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import {
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { and, eq } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { employees, leaveBalances, employeeLeaveOverrides, leavePolicies } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { LeaveAuditService } from '@/hr/leave-audit.service';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';
import type { AppRole } from '@/hr/roles.decorator';
import type { Request } from 'express';

interface AuthedRequest extends Request {
  user: { id: string; email: string; role: AppRole };
}

class PatchLeaveOverrideDto {
  @IsInt()
  @Min(2020)
  @Max(2100)
  year!: number;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsNumber()
  @Min(0)
  @Max(120)
  quotaOverride?: number | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsNumber()
  @Min(-120)
  @Max(120)
  adjustment?: number | null;

  @IsString()
  @MinLength(3)
  reason!: string;
}

@ApiTags('admin/employee-leave-overrides')
@ApiBearerAuth()
@RequiresRoute('admin.employees')
@Controller('admin/employees')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
@Roles('hr', 'system_admin')
export class EmployeeLeaveOverridesController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly audit: LeaveAuditService,
  ) {}

  @Get(':id/leave-balances')
  async getBalances(@Param('id') id: string, @Query('year') yearParam?: string) {
    const { countryCode } = await this.assertEmployeeExists(id);
    const year = yearParam ? parseInt(yearParam, 10) : new Date().getUTCFullYear();
    if (Number.isNaN(year)) throw new BadRequestException('year must be an integer');

    const [balanceRows, overrideRows, policy] = await Promise.all([
      this.db
        .select()
        .from(leaveBalances)
        .where(and(eq(leaveBalances.employeeId, id), eq(leaveBalances.year, year))),
      this.db
        .select()
        .from(employeeLeaveOverrides)
        .where(
          and(eq(employeeLeaveOverrides.employeeId, id), eq(employeeLeaveOverrides.year, year)),
        ),
      this.resolvePolicy(countryCode),
    ]);

    const overrideMap = new Map(overrideRows.map((r) => [r.leaveType, r]));
    const balanceMap = new Map(balanceRows.map((r) => [r.leaveType, r]));

    const leaveTypes = new Set([
      'annual',
      ...Object.keys(policy.specialQuotas),
      ...balanceMap.keys(),
      ...overrideMap.keys(),
    ]);

    const balances = Array.from(leaveTypes).map((leaveType) => {
      const balance = balanceMap.get(leaveType);
      const override = overrideMap.get(leaveType);
      const policyQuota =
        leaveType === 'annual' ? policy.baseAnnualQuota : (policy.specialQuotas[leaveType] ?? 0);
      const quotaOverride = override?.quotaOverride != null ? Number(override.quotaOverride) : null;
      const effectiveQuota = quotaOverride ?? policyQuota;
      const accrued = balance ? Number(balance.accrued) : 0;
      const used = balance ? Number(balance.used) : 0;
      const carriedIn = balance ? Number(balance.carriedIn) : 0;
      const adjustment = override?.adjustment != null ? Number(override.adjustment) : 0;
      // Admin override semantics: quotaOverride (when set) replaces accrued
      // for the year so the override actually changes the available figure
      // — keep this in lockstep with computeAvailableDays in leave.controller.
      const effectiveAccrued = quotaOverride ?? accrued;

      return {
        leaveType,
        policyQuota,
        quotaOverride,
        effectiveQuota,
        accrued,
        used,
        carriedIn,
        adjustment,
        balance: effectiveAccrued + carriedIn + adjustment - used,
      };
    });

    return { year, balances };
  }

  @Patch(':id/leave-balances/:leaveType')
  async patchBalance(
    @Param('id') id: string,
    @Param('leaveType') leaveType: string,
    @Body() dto: PatchLeaveOverrideDto,
    @Req() req: AuthedRequest,
  ) {
    const currentYear = new Date().getUTCFullYear();
    if (dto.year !== currentYear) {
      throw new BadRequestException(`Can only edit balances for the current year (${currentYear})`);
    }

    await this.assertEmployeeExists(id); // validates existence; countryCode not needed here

    const [existing] = await this.db
      .select()
      .from(employeeLeaveOverrides)
      .where(
        and(
          eq(employeeLeaveOverrides.employeeId, id),
          eq(employeeLeaveOverrides.year, dto.year),
          eq(employeeLeaveOverrides.leaveType, leaveType),
        ),
      )
      .limit(1);

    const previousQuotaOverride =
      existing?.quotaOverride != null ? Number(existing.quotaOverride) : null;
    const previousAdjustment = existing?.adjustment != null ? Number(existing.adjustment) : null;

    const newQuotaOverride =
      dto.quotaOverride !== undefined ? dto.quotaOverride : previousQuotaOverride;
    const newAdjustment = dto.adjustment !== undefined ? dto.adjustment : previousAdjustment;

    await this.db
      .insert(employeeLeaveOverrides)
      .values({
        employeeId: id,
        year: dto.year,
        leaveType,
        quotaOverride: newQuotaOverride != null ? String(newQuotaOverride) : null,
        adjustment: newAdjustment != null ? String(newAdjustment) : null,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [
          employeeLeaveOverrides.employeeId,
          employeeLeaveOverrides.year,
          employeeLeaveOverrides.leaveType,
        ],
        set: {
          quotaOverride: newQuotaOverride != null ? String(newQuotaOverride) : null,
          adjustment: newAdjustment != null ? String(newAdjustment) : null,
          updatedAt: new Date(),
        },
      });

    await this.audit.record({
      actorId: req.user.id,
      actorRole: req.user.role,
      employeeId: id,
      leaveRequestId: null,
      action: 'admin_adjusted',
      leaveType,
      days: dto.adjustment ?? null,
      comment: `${dto.reason} | quota: ${previousQuotaOverride} → ${newQuotaOverride} | adj: ${previousAdjustment} → ${newAdjustment}`,
      ip: req.ip,
    });

    return { ok: true };
  }

  private async assertEmployeeExists(id: string): Promise<{ countryCode: string | null }> {
    const [row] = await this.db
      .select({ id: employees.id, countryCode: employees.countryCode })
      .from(employees)
      .where(eq(employees.id, id))
      .limit(1);
    if (!row) throw new NotFoundException('Employee not found');
    return { countryCode: row.countryCode };
  }

  private async resolvePolicy(countryCode: string | null) {
    const rows = await this.db.select().from(leavePolicies);
    const globalRow = rows.find((r) => r.scope === 'global');
    const countryRow = countryCode
      ? rows.find((r) => r.scope === 'country' && r.countryCode === countryCode)
      : undefined;
    const policy = countryRow ?? globalRow;
    if (!policy) throw new Error('leave_policies global row missing');

    return {
      baseAnnualQuota: Number(policy.baseAnnualQuota),
      specialQuotas: (policy.specialQuotas as Record<string, number>) ?? {},
    };
  }
}
