import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  UseGuards,
  Inject,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { isUniqueViolation } from '@/common/errors/pg-error';
import { ApiTags, ApiBearerAuth, ApiProperty } from '@nestjs/swagger';
import { IsString, IsOptional, IsBoolean, MaxLength } from 'class-validator';
import { asc, eq } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { costCenters } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';

export class CostCenterCreateDto {
  @ApiProperty()
  @IsString()
  @MaxLength(120)
  name!: string;
  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class CostCenterPatchDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;
  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

@ApiTags('admin/cost-centers')
@ApiBearerAuth()
@RequiresRoute('admin.costCenters')
@Controller('admin/cost-centers')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
export class CostCentersController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  async list() {
    const rows = await this.db.select().from(costCenters).orderBy(asc(costCenters.name));
    return { costCenters: rows };
  }

  @Post()
  @Roles('hr', 'director', 'system_admin')
  async create(@Body() dto: CostCenterCreateDto) {
    try {
      const [row] = await this.db
        .insert(costCenters)
        .values({
          name: dto.name.trim(),
          active: dto.active ?? true,
        })
        .returning();
      return { costCenter: row };
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException(`cost center "${dto.name}" already exists`);
      }
      throw err;
    }
  }

  @Patch(':id')
  @Roles('hr', 'director', 'system_admin')
  async patch(@Param('id') id: string, @Body() dto: CostCenterPatchDto) {
    const patch: Partial<{ name: string; active: boolean }> = {};
    if (dto.name !== undefined) patch.name = dto.name.trim();
    if (dto.active !== undefined) patch.active = dto.active;
    if (Object.keys(patch).length === 0) {
      const [row] = await this.db.select().from(costCenters).where(eq(costCenters.id, id)).limit(1);
      if (!row) throw new NotFoundException();
      return { costCenter: row };
    }
    try {
      const [row] = await this.db
        .update(costCenters)
        .set(patch)
        .where(eq(costCenters.id, id))
        .returning();
      if (!row) throw new NotFoundException();
      return { costCenter: row };
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException(`cost center "${dto.name}" already exists`);
      }
      throw err;
    }
  }

  @Delete(':id')
  @Roles('hr', 'director', 'system_admin')
  async remove(@Param('id') id: string) {
    const [row] = await this.db
      .update(costCenters)
      .set({ active: false })
      .where(eq(costCenters.id, id))
      .returning();
    if (!row) throw new NotFoundException();
    return { costCenter: row };
  }
}
