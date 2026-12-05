import {
  Controller,
  Get,
  Post,
  Body,
  Query,
  UseGuards,
  Inject,
  BadRequestException,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { IsString, IsNumber, IsOptional, MaxLength, Min, Max, IsDateString } from 'class-validator';
import { desc, eq, and } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { payrollConstants } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';

export class ConstantCreateDto {
  @IsString()
  @MaxLength(10)
  countryCode!: string;

  @IsString()
  @MaxLength(120)
  key!: string;

  @IsNumber()
  @Min(-1_000_000_000_000)
  @Max(1_000_000_000_000)
  value!: number;

  @IsDateString()
  effectiveFrom!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

@ApiTags('admin/payroll/constants')
@ApiBearerAuth()
@RequiresRoute('admin.payroll.constants')
@Controller('admin/payroll/constants')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
@Roles('hr', 'system_admin')
export class PayrollConstantsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  async latest(@Query('country') country: string) {
    if (!country) throw new BadRequestException('country query param is required');

    const rows = await this.db
      .select()
      .from(payrollConstants)
      .where(eq(payrollConstants.countryCode, country.toUpperCase()))
      .orderBy(desc(payrollConstants.effectiveFrom));

    // Deduplicate: keep first occurrence per key (latest effectiveFrom)
    const seen = new Set<string>();
    const latest = rows.filter((r) => {
      if (seen.has(r.key)) return false;
      seen.add(r.key);
      return true;
    });

    return { constants: latest };
  }

  @Get('history')
  async history(@Query('country') country: string, @Query('key') key: string) {
    if (!country) throw new BadRequestException('country query param is required');
    if (!key) throw new BadRequestException('key query param is required');

    const rows = await this.db
      .select()
      .from(payrollConstants)
      .where(
        and(eq(payrollConstants.countryCode, country.toUpperCase()), eq(payrollConstants.key, key)),
      )
      .orderBy(desc(payrollConstants.effectiveFrom));

    return { rows };
  }

  @Post()
  async create(@Body() dto: ConstantCreateDto) {
    const [constant] = await this.db
      .insert(payrollConstants)
      .values({
        countryCode: dto.countryCode.toUpperCase(),
        key: dto.key,
        value: String(dto.value),
        effectiveFrom: dto.effectiveFrom,
        note: dto.note,
      })
      .returning();
    return { constant };
  }
}
