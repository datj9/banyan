import {
  Controller,
  Get,
  Patch,
  Post,
  Delete,
  Body,
  Param,
  UseGuards,
  Inject,
  NotFoundException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiProperty } from '@nestjs/swagger';
import {
  IsArray,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  ArrayMaxSize,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { and, eq, isNull } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { countries, leavePolicies } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { LeaveAccrualSyncService } from '@/hr/leave-accrual-sync.service';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';

const GLOBAL_KEY = 'global';
const SPECIAL_QUOTAS_MAX_KEYS = 50;
const SPECIAL_QUOTA_KEY_RX = /^[a-z0-9_]{2,40}$/;

class TenureMilestoneDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  @Max(60)
  years!: number;

  @ApiProperty()
  @IsNumber()
  @Min(0)
  @Max(30)
  bonus!: number;
}

export class LeavePolicyPatchDto {
  @ApiProperty({ required: false, description: 'Base annual leave quota (days/year). Min 0.5.' })
  @IsOptional()
  @IsNumber()
  @Min(0.5)
  @Max(60)
  baseAnnualQuota?: number;

  @ApiProperty({
    required: false,
    description:
      'Day-of-month the accrual cron processes balances. Constrained to 1..28 to dodge Feb edge cases.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(28)
  accrualDay?: number;

  @ApiProperty({
    required: false,
    description: 'Carry-forward cap. Total balance (carry+accrual) cannot exceed this.',
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(120)
  carryCap?: number;

  @ApiProperty({ required: false, type: [TenureMilestoneDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => TenureMilestoneDto)
  tenureMilestones?: TenureMilestoneDto[];

  @ApiProperty({
    required: false,
    description: 'Flat per-leave-type quotas (e.g. {"sick":1,"marriage":3}).',
  })
  @IsOptional()
  @IsObject()
  specialQuotas?: Record<string, number>;
}

@ApiTags('admin/leave-policy')
@ApiBearerAuth()
@RequiresRoute('admin.leavePolicy')
@Controller('admin/leave-policy')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
@Roles('hr', 'system_admin')
export class LeavePolicyController {
  private readonly logger = new Logger(LeavePolicyController.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly accrualSync: LeaveAccrualSyncService,
  ) {}

  /**
   * Manually force a leave-accrual sync for every active employee, bypassing
   * the day-of-month gate. Mirrors the external-scheduler endpoint at
   * `/cron/sync-leave-accruals` but is gated by admin JWT instead of
   * CRON_SECRET so HR can trigger it from the policy UI.
   */
  @Post('sync-accruals')
  async syncAccruals() {
    const now = new Date();
    const result = await this.accrualSync.runDaily(now, now);
    return { ok: true, ranAt: now.toISOString(), ...result };
  }

  /**
   * List all leave policies. The `global` row is the fallback applied to
   * employees whose country has no override. Country rows are keyed on the
   * ISO 3166-1 alpha-2 code (FK to countries.code).
   */
  @Get()
  async list() {
    const rows = await this.db.select().from(leavePolicies);
    const global = rows.find((r) => r.scope === 'global') ?? null;
    const countryRows = rows
      .filter((r) => r.scope === 'country' && r.countryCode)
      .sort((a, b) => (a.countryCode ?? '').localeCompare(b.countryCode ?? ''));
    return { global, countries: countryRows };
  }

  /**
   * Single policy lookup. `:scope` is either 'global' or a country code.
   */
  @Get(':scope')
  async get(@Param('scope') scope: string) {
    const row = await this.findRow(scope);
    if (!row) throw new NotFoundException();
    return { policy: row };
  }

  /**
   * Upsert a policy. `:scope='global'` updates the singleton fallback;
   * `:scope=<ISO-2>` updates the country override, creating the row on
   * first PATCH if it doesn't exist yet.
   */
  @Patch(':scope')
  async patch(@Param('scope') scope: string, @Body() dto: LeavePolicyPatchDto) {
    const isGlobal = scope === GLOBAL_KEY;
    const countryCode = isGlobal ? null : await this.assertCountryExists(scope);

    if (dto.specialQuotas !== undefined) {
      const entries = Object.entries(dto.specialQuotas);
      if (entries.length > SPECIAL_QUOTAS_MAX_KEYS) {
        throw new BadRequestException(
          `specialQuotas must contain at most ${SPECIAL_QUOTAS_MAX_KEYS} entries`,
        );
      }
      for (const [key, value] of entries) {
        if (!SPECIAL_QUOTA_KEY_RX.test(key)) {
          throw new BadRequestException(
            `specialQuotas.${key} must be a lower_snake slug between 2 and 40 chars`,
          );
        }
        if (key === 'annual') {
          throw new BadRequestException(
            `specialQuotas.annual is reserved — 'annual' is managed by the accrual engine and cannot be set as a special quota`,
          );
        }
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 60) {
          throw new BadRequestException(`specialQuotas.${key} must be a number between 0 and 60`);
        }
      }
    }

    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (dto.baseAnnualQuota !== undefined) {
      updates['baseAnnualQuota'] = dto.baseAnnualQuota.toFixed(1);
    }
    if (dto.accrualDay !== undefined) updates['accrualDay'] = dto.accrualDay;
    if (dto.carryCap !== undefined) updates['carryCap'] = dto.carryCap.toFixed(1);
    if (dto.tenureMilestones !== undefined) updates['tenureMilestones'] = dto.tenureMilestones;
    if (dto.specialQuotas !== undefined) updates['specialQuotas'] = dto.specialQuotas;

    const existing = await this.findRow(scope);

    let policy: typeof leavePolicies.$inferSelect;

    if (!existing) {
      // Country row doesn't exist yet — create it. Global is created by the
      // seed migration so it should always exist; missing global is a 404.
      if (isGlobal) throw new NotFoundException('Leave policy not seeded');
      const [created] = await this.db
        .insert(leavePolicies)
        .values({
          scope: 'country',
          countryCode,
          ...updates,
        })
        .returning();
      if (!created) throw new NotFoundException('Insert returned no row');
      policy = created;
    } else {
      const where = isGlobal
        ? and(eq(leavePolicies.scope, 'global'), isNull(leavePolicies.countryCode))
        : and(eq(leavePolicies.scope, 'country'), eq(leavePolicies.countryCode, countryCode!));

      const [row] = await this.db.update(leavePolicies).set(updates).where(where).returning();
      if (!row) throw new NotFoundException();
      policy = row;
    }

    // AC1.1 — trigger a full accrual sync so every affected employee's
    // leave_balances snapshot reflects the new policy immediately.
    const now = new Date();
    try {
      const syncResult = await this.accrualSync.runDaily(now, now);
      return { policy, syncedAt: now.toISOString(), syncedEmployees: syncResult.processed };
    } catch (err) {
      // Sync failure is non-fatal — the policy write already committed.
      // HR can retry via the "Force sync now" button.
      this.logger.error({ err }, 'leave accrual sync failed after policy PATCH');
      const errorMessage = err instanceof Error ? err.message : String(err);
      return { policy, syncFailed: true, error: errorMessage };
    }
  }

  /**
   * Remove a country override; affected employees fall back to the global
   * policy on the next accrual cycle. Global is locked to prevent leaving
   * employees with no policy at all.
   */
  @Delete(':scope')
  async remove(@Param('scope') scope: string) {
    if (scope === GLOBAL_KEY) {
      throw new BadRequestException('global policy cannot be deleted');
    }
    const countryCode = await this.assertCountryExists(scope);
    const [removed] = await this.db
      .delete(leavePolicies)
      .where(and(eq(leavePolicies.scope, 'country'), eq(leavePolicies.countryCode, countryCode)))
      .returning();
    if (!removed) throw new NotFoundException();
    return { ok: true };
  }

  // ── helpers ────────────────────────────────────────────────────────────────

  private async findRow(scope: string) {
    if (scope === GLOBAL_KEY) {
      const [row] = await this.db
        .select()
        .from(leavePolicies)
        .where(and(eq(leavePolicies.scope, 'global'), isNull(leavePolicies.countryCode)))
        .limit(1);
      return row ?? null;
    }
    const code = scope.toUpperCase();
    const [row] = await this.db
      .select()
      .from(leavePolicies)
      .where(and(eq(leavePolicies.scope, 'country'), eq(leavePolicies.countryCode, code)))
      .limit(1);
    return row ?? null;
  }

  private async assertCountryExists(rawCode: string): Promise<string> {
    const code = rawCode.toUpperCase();
    if (!/^[A-Z]{2}$/.test(code)) {
      throw new BadRequestException(`invalid country code: ${rawCode}`);
    }
    const [row] = await this.db
      .select({ code: countries.code })
      .from(countries)
      .where(eq(countries.code, code))
      .limit(1);
    if (!row) throw new BadRequestException(`unknown country code: ${code}`);
    return code;
  }
}
