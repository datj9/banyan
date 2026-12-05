import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  UseGuards,
  Inject,
  NotFoundException,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { IsString, IsOptional, IsBoolean, IsInt, Max, MaxLength, Min } from 'class-validator';
import { asc, eq } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { countries } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';

export class CountryCreateDto {
  @IsString()
  @MaxLength(10)
  code!: string;

  @IsString()
  @MaxLength(120)
  name!: string;

  @IsString()
  @MaxLength(10)
  currency!: string;

  @IsOptional()
  @IsString()
  @MaxLength(5)
  fiscalYearStart?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(365)
  defaultProbationDays?: number;
}

export class CountryPatchDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  currency?: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(365)
  defaultProbationDays?: number;
}

@ApiTags('admin/payroll/countries')
@ApiBearerAuth()
@RequiresRoute('admin.payroll.countries')
@Controller('admin/payroll/countries')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
@Roles('hr', 'system_admin')
export class PayrollCountriesController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  async list() {
    const rows = await this.db.select().from(countries).orderBy(asc(countries.code));
    return { countries: rows };
  }

  @Post()
  async create(@Body() dto: CountryCreateDto) {
    const [country] = await this.db
      .insert(countries)
      .values({
        code: dto.code.toUpperCase(),
        name: dto.name,
        currency: dto.currency.toUpperCase(),
        fiscalYearStart: dto.fiscalYearStart ?? '01-01',
        defaultProbationDays: dto.defaultProbationDays ?? 90,
      })
      .returning();
    return { country };
  }

  @Patch(':code')
  async patch(@Param('code') code: string, @Body() dto: CountryPatchDto) {
    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (dto.name !== undefined) updates['name'] = dto.name;
    if (dto.currency !== undefined) updates['currency'] = dto.currency.toUpperCase();
    if (dto.active !== undefined) updates['active'] = dto.active;
    if (dto.defaultProbationDays !== undefined) {
      updates['defaultProbationDays'] = dto.defaultProbationDays;
    }

    const [country] = await this.db
      .update(countries)
      .set(updates)
      .where(eq(countries.code, code.toUpperCase()))
      .returning();

    if (!country) throw new NotFoundException();
    return { country };
  }
}
