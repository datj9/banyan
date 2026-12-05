import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  Inject,
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiProperty } from '@nestjs/swagger';
import { IsString, IsOptional, Matches, MaxLength } from 'class-validator';
import { and, asc, between, eq, inArray } from 'drizzle-orm';
import { isUniqueViolation } from '@/common/errors/pg-error';
import { DB, type Db } from '@/db/db.module';
import { countries, publicHolidays } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RANGE_DAYS = 31;
const MS_PER_DAY = 86_400_000;

function parseUtcDate(value: string, field: string): number {
  const parts = value.split('-');
  const y = Number(parts[0]);
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  const ms = Date.UTC(y, m - 1, d);
  if (formatUtcDate(ms) !== value) {
    throw new BadRequestException(`${field} must be a valid calendar date`);
  }
  return ms;
}

function formatUtcDate(ms: number): string {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function expandDateRange(startDate: string, endDate: string): string[] {
  const start = parseUtcDate(startDate, 'date');
  const end = parseUtcDate(endDate, 'endDate');
  if (end < start) {
    throw new BadRequestException('endDate must be on or after date');
  }
  const days = Math.round((end - start) / MS_PER_DAY) + 1;
  if (days > MAX_RANGE_DAYS) {
    throw new BadRequestException('date range must not exceed 31 days');
  }
  const out: string[] = [];
  for (let i = 0; i < days; i += 1) {
    out.push(formatUtcDate(start + i * MS_PER_DAY));
  }
  return out;
}

export class PublicHolidayCreateDto {
  @ApiProperty({ description: 'ISO 3166-1 alpha-2 country code (e.g. ID, VN)' })
  @IsString()
  @Matches(/^[A-Za-z]{2}$/, { message: 'countryCode must be ISO 3166-1 alpha-2 (e.g. ID, VN)' })
  countryCode!: string;

  @ApiProperty({ description: 'YYYY-MM-DD' })
  @IsString()
  @Matches(DATE_PATTERN, { message: 'date must be YYYY-MM-DD' })
  date!: string;

  @ApiProperty({
    required: false,
    description: 'Optional end of inclusive date range, YYYY-MM-DD. Defaults to `date`.',
  })
  @IsOptional()
  @IsString()
  @Matches(DATE_PATTERN, { message: 'endDate must be YYYY-MM-DD' })
  endDate?: string;

  @ApiProperty()
  @IsString()
  @MaxLength(120)
  name!: string;
}

export class PublicHolidayPatchDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @Matches(DATE_PATTERN, { message: 'date must be YYYY-MM-DD' })
  date?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;
}

@ApiTags('admin/public-holidays')
@ApiBearerAuth()
@RequiresRoute('admin.publicHolidays')
@Controller('admin/public-holidays')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
export class PublicHolidaysController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  async list(@Query('country') country?: string, @Query('year') year?: string) {
    const conditions = [];
    if (country !== undefined && country !== '') {
      if (!/^[A-Za-z]{2}$/.test(country)) {
        throw new BadRequestException('country must be ISO 3166-1 alpha-2 (e.g. ID, VN)');
      }
      conditions.push(eq(publicHolidays.countryCode, country.toUpperCase()));
    }
    if (year !== undefined && year !== '') {
      if (!/^\d{4}$/.test(year)) {
        throw new BadRequestException('year must be a 4-digit calendar year');
      }
      conditions.push(between(publicHolidays.date, `${year}-01-01`, `${year}-12-31`));
    }
    const rows = await this.db
      .select()
      .from(publicHolidays)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(asc(publicHolidays.countryCode), asc(publicHolidays.date));
    return { holidays: rows };
  }

  @Post()
  @Roles('hr', 'system_admin')
  async create(@Body() dto: PublicHolidayCreateDto) {
    const countryCode = dto.countryCode.toUpperCase();
    await this.assertCountryExists(countryCode);
    const name = dto.name.trim();
    const endDate = dto.endDate ?? dto.date;
    const dates = expandDateRange(dto.date, endDate);

    if (dates.length === 1) {
      try {
        const [row] = await this.db
          .insert(publicHolidays)
          .values({ countryCode, date: dto.date, name })
          .returning();
        return { holiday: row };
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw new ConflictException(
            `a public holiday already exists for ${countryCode} on ${dto.date}`,
          );
        }
        throw err;
      }
    }

    return this.db.transaction(async (tx) => {
      const existing = await tx
        .select({ date: publicHolidays.date })
        .from(publicHolidays)
        .where(
          and(eq(publicHolidays.countryCode, countryCode), inArray(publicHolidays.date, dates)),
        )
        .limit(1);
      if (existing.length > 0) {
        throw new ConflictException(
          `one or more dates in the range already have a public holiday for ${countryCode}`,
        );
      }
      try {
        const rows = await tx
          .insert(publicHolidays)
          .values(dates.map((date) => ({ countryCode, date, name })))
          .returning();
        return { holidays: rows };
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw new ConflictException(
            `one or more dates in the range already have a public holiday for ${countryCode}`,
          );
        }
        throw err;
      }
    });
  }

  @Patch(':id')
  @Roles('hr', 'system_admin')
  async patch(@Param('id') id: string, @Body() dto: PublicHolidayPatchDto) {
    const patch: Partial<{ date: string; name: string }> = {};
    if (dto.date !== undefined) patch.date = dto.date;
    if (dto.name !== undefined) patch.name = dto.name.trim();
    if (Object.keys(patch).length === 0) {
      const [existing] = await this.db
        .select()
        .from(publicHolidays)
        .where(eq(publicHolidays.id, id))
        .limit(1);
      if (!existing) throw new NotFoundException();
      return { holiday: existing };
    }
    try {
      const [row] = await this.db
        .update(publicHolidays)
        .set(patch)
        .where(eq(publicHolidays.id, id))
        .returning();
      if (!row) throw new NotFoundException();
      return { holiday: row };
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException(
          'another public holiday already exists for this country and date',
        );
      }
      throw err;
    }
  }

  @Delete(':id')
  @Roles('hr', 'system_admin')
  async remove(@Param('id') id: string) {
    const [row] = await this.db.delete(publicHolidays).where(eq(publicHolidays.id, id)).returning();
    if (!row) throw new NotFoundException();
    return { holiday: row };
  }

  private async assertCountryExists(countryCode: string): Promise<void> {
    const [row] = await this.db
      .select({ code: countries.code })
      .from(countries)
      .where(eq(countries.code, countryCode))
      .limit(1);
    if (!row) {
      throw new BadRequestException(`unknown country ${countryCode}`);
    }
  }
}
