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
  BadRequestException,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiProperty } from '@nestjs/swagger';
import { IsString, IsOptional, IsBoolean, IsInt, MaxLength, Matches } from 'class-validator';
import { asc, eq } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { claimCategories } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';
import { isUniqueViolation } from '@/common/errors/pg-error';

const CODE_RX = /^[a-z0-9_]{2,40}$/;
const COLOR_RX = /^#[0-9a-fA-F]{6}$/;

export class ClaimCategoryCreateDto {
  @ApiProperty({ description: 'Slug, lowercase letters/digits/underscore' })
  @IsString()
  @Matches(CODE_RX, { message: 'code must be lower_snake' })
  code!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(80)
  nameEn!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(80)
  nameId!: string;

  @ApiProperty({ required: false, description: '#RRGGBB hex' })
  @IsOptional()
  @IsString()
  @Matches(COLOR_RX, { message: 'color must be #RRGGBB' })
  color?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  sortOrder?: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class ClaimCategoryPatchDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  nameEn?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  nameId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @Matches(COLOR_RX, { message: 'color must be #RRGGBB' })
  color?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  sortOrder?: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

@ApiTags('admin/claim-categories')
@ApiBearerAuth()
@RequiresRoute('admin.claimCategories')
@Controller('admin/claim-categories')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
export class ClaimCategoriesController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  async list() {
    const rows = await this.db
      .select()
      .from(claimCategories)
      .orderBy(asc(claimCategories.sortOrder), asc(claimCategories.nameEn));
    return { categories: rows };
  }

  @Post()
  @Roles('hr', 'director', 'system_admin')
  async create(@Body() dto: ClaimCategoryCreateDto) {
    try {
      const [row] = await this.db
        .insert(claimCategories)
        .values({
          code: dto.code,
          nameEn: dto.nameEn.trim(),
          nameId: dto.nameId.trim(),
          color: dto.color ?? '#94a3b8',
          sortOrder: dto.sortOrder ?? 0,
          active: dto.active ?? true,
        })
        .returning();
      return { category: row };
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException(`category code "${dto.code}" already exists`);
      }
      throw err;
    }
  }

  @Patch(':id')
  @Roles('hr', 'director', 'system_admin')
  async patch(@Param('id') id: string, @Body() dto: ClaimCategoryPatchDto) {
    const patch: Record<string, unknown> = {};
    if (dto.nameEn !== undefined) patch.nameEn = dto.nameEn.trim();
    if (dto.nameId !== undefined) patch.nameId = dto.nameId.trim();
    if (dto.color !== undefined) patch.color = dto.color;
    if (dto.sortOrder !== undefined) patch.sortOrder = dto.sortOrder;
    if (dto.active !== undefined) patch.active = dto.active;
    if (Object.keys(patch).length === 0) {
      throw new BadRequestException('no fields to update');
    }
    patch.updatedAt = new Date();
    const [row] = await this.db
      .update(claimCategories)
      .set(patch)
      .where(eq(claimCategories.id, id))
      .returning();
    if (!row) throw new NotFoundException();
    return { category: row };
  }

  @Delete(':id')
  @Roles('hr', 'director', 'system_admin')
  async remove(@Param('id') id: string) {
    const [row] = await this.db
      .update(claimCategories)
      .set({ active: false, updatedAt: new Date() })
      .where(eq(claimCategories.id, id))
      .returning();
    if (!row) throw new NotFoundException();
    return { category: row };
  }
}
