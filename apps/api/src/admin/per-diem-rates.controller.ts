import {
  Controller,
  Get,
  Patch,
  Body,
  Param,
  UseGuards,
  Inject,
  NotFoundException,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiProperty } from '@nestjs/swagger';
import { IsString, IsOptional, IsBoolean, IsInt, Min, Matches } from 'class-validator';
import { asc, eq } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { perDiemRates } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';

export class PerDiemRatePatchDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  @Min(0)
  amount?: number;

  @ApiProperty({ required: false, description: 'ISO 4217 currency code' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{3}$/, { message: 'currency must be ISO 4217' })
  currency?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

@ApiTags('admin/per-diem-rates')
@ApiBearerAuth()
@RequiresRoute('admin.perDiemRates')
@Controller('admin/per-diem-rates')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
export class PerDiemRatesController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  async list() {
    const rows = await this.db.select().from(perDiemRates).orderBy(asc(perDiemRates.kind));
    return { rates: rows };
  }

  @Patch(':id')
  @Roles('hr', 'director', 'system_admin')
  async patch(@Param('id') id: string, @Body() dto: PerDiemRatePatchDto) {
    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (dto.amount !== undefined) patch.amount = dto.amount;
    if (dto.currency !== undefined) patch.currency = dto.currency;
    if (dto.active !== undefined) patch.active = dto.active;
    const [row] = await this.db
      .update(perDiemRates)
      .set(patch)
      .where(eq(perDiemRates.id, id))
      .returning();
    if (!row) throw new NotFoundException();
    return { rate: row };
  }
}
