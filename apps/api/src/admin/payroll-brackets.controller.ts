import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Query,
  UseGuards,
  Inject,
  BadRequestException,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import {
  IsString,
  IsArray,
  IsIn,
  ValidateNested,
  ArrayMinSize,
  IsNumber,
  MaxLength,
  Min,
  Max,
  IsDateString,
  ArrayMaxSize,
} from 'class-validator';
import { Type } from 'class-transformer';
import { desc, eq } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { taxBrackets } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';

const BRACKET_KINDS = ['marginal', 'flat'] as const;

export class BracketRowDto {
  @IsNumber()
  @Min(0)
  @Max(1_000_000_000_000)
  threshold!: number;

  @IsNumber()
  @Min(0)
  @Max(1)
  rate!: number;
}

export class BracketCreateDto {
  @IsString()
  @MaxLength(80)
  code!: string;

  @IsString()
  @MaxLength(10)
  countryCode!: string;

  @IsIn(BRACKET_KINDS as unknown as string[])
  kind!: (typeof BRACKET_KINDS)[number];

  @IsDateString()
  effectiveFrom!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => BracketRowDto)
  rows!: BracketRowDto[];
}

@ApiTags('admin/payroll/brackets')
@ApiBearerAuth()
@RequiresRoute('admin.payroll.brackets')
@Controller('admin/payroll/brackets')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
@Roles('hr', 'system_admin')
export class PayrollBracketsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  async latest(@Query('country') country: string) {
    if (!country) throw new BadRequestException('country query param is required');

    const rows = await this.db
      .select()
      .from(taxBrackets)
      .where(eq(taxBrackets.countryCode, country.toUpperCase()))
      .orderBy(desc(taxBrackets.effectiveFrom));

    // Deduplicate: keep first occurrence per code (latest effectiveFrom)
    const seen = new Set<string>();
    const latest = rows.filter((r) => {
      if (seen.has(r.code)) return false;
      seen.add(r.code);
      return true;
    });

    return { brackets: latest };
  }

  @Get(':code/history')
  async history(@Param('code') code: string) {
    const rows = await this.db
      .select()
      .from(taxBrackets)
      .where(eq(taxBrackets.code, code))
      .orderBy(desc(taxBrackets.effectiveFrom));

    return { rows };
  }

  @Post()
  async create(@Body() dto: BracketCreateDto) {
    // Validate rows sorted ascending by threshold
    for (let i = 1; i < dto.rows.length; i++) {
      if (dto.rows[i]!.threshold <= dto.rows[i - 1]!.threshold) {
        throw new BadRequestException(
          `rows must be sorted ascending by threshold; row ${i} threshold ${dto.rows[i]!.threshold} <= row ${i - 1} threshold ${dto.rows[i - 1]!.threshold}`,
        );
      }
    }

    const [bracket] = await this.db
      .insert(taxBrackets)
      .values({
        code: dto.code,
        countryCode: dto.countryCode.toUpperCase(),
        kind: dto.kind,
        effectiveFrom: dto.effectiveFrom,
        rows: dto.rows,
      })
      .returning();

    return { bracket };
  }
}
