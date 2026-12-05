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
  ConflictException,
} from '@nestjs/common';
import { isUniqueViolation } from '@/common/errors/pg-error';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { IsString, IsOptional, IsInt, IsBoolean, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { asc, eq } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { jobGrades } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';

export class JobGradeCreateDto {
  @ApiProperty()
  @IsString()
  @MaxLength(40)
  code!: string;
  @ApiProperty()
  @IsString()
  @MaxLength(120)
  name!: string;
  @ApiProperty()
  @IsString()
  @MaxLength(120)
  category!: string;
  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  sortOrder?: number;
  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class JobGradePatchDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  category?: string;
  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  sortOrder?: number;
  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

@ApiTags('admin/job-grades')
@ApiBearerAuth()
@RequiresRoute('admin.jobGrades')
@Controller('admin/job-grades')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
export class JobGradesController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  async list() {
    const rows = await this.db
      .select()
      .from(jobGrades)
      .orderBy(asc(jobGrades.sortOrder), asc(jobGrades.name));
    return { grades: rows };
  }

  @Post()
  @Roles('hr', 'director', 'system_admin')
  async create(@Body() dto: JobGradeCreateDto) {
    try {
      const [row] = await this.db
        .insert(jobGrades)
        .values({
          code: dto.code,
          name: dto.name,
          category: dto.category,
          sortOrder: dto.sortOrder ?? 0,
          active: dto.active ?? true,
        })
        .returning();
      return { grade: row };
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException(`job grade code "${dto.code}" already exists`);
      }
      throw err;
    }
  }

  @Patch(':id')
  @Roles('hr', 'director', 'system_admin')
  async patch(@Param('id') id: string, @Body() dto: JobGradePatchDto) {
    const [row] = await this.db
      .update(jobGrades)
      .set({ ...dto, updatedAt: new Date() })
      .where(eq(jobGrades.id, id))
      .returning();
    if (!row) throw new NotFoundException();
    return { grade: row };
  }
}
