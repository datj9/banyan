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
  NotFoundException,
  BadRequestException,
  Request,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiProperty, ApiQuery } from '@nestjs/swagger';
import { IsString, IsOptional, MaxLength, IsIn, IsUUID } from 'class-validator';
import { eq, desc, sql } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { jobOpenings, candidates } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';
import { extractUserId } from '@/auth/extract-user-id';

const JOB_OPENING_STATUSES = ['open', 'on_hold', 'closed'] as const;
type JobOpeningStatus = (typeof JOB_OPENING_STATUSES)[number];

const EMPLOYMENT_TYPES = ['full_time', 'part_time', 'contract', 'internship'] as const;
type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];

export class JobOpeningCreateDto {
  @ApiProperty()
  @IsString()
  @MaxLength(200)
  title!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  department?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  costCenterId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  description?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  requirements?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  location?: string;

  @ApiProperty({ required: false, enum: EMPLOYMENT_TYPES })
  @IsOptional()
  @IsString()
  @IsIn(EMPLOYMENT_TYPES)
  employmentType?: EmploymentType;
}

export class JobOpeningPatchDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  department?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  costCenterId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  description?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  requirements?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  location?: string;

  @ApiProperty({ required: false, enum: EMPLOYMENT_TYPES })
  @IsOptional()
  @IsString()
  @IsIn(EMPLOYMENT_TYPES)
  employmentType?: EmploymentType;

  @ApiProperty({ required: false, enum: JOB_OPENING_STATUSES })
  @IsOptional()
  @IsString()
  @IsIn(JOB_OPENING_STATUSES)
  status?: JobOpeningStatus;
}

/** Build a trimmed patch object from the DTO. Returns null if no fields to update. */
export function buildJobOpeningPatch(dto: JobOpeningPatchDto): Record<string, unknown> | null {
  const patch: Record<string, unknown> = {};
  if (dto.title !== undefined) patch.title = dto.title.trim();
  if (dto.department !== undefined) patch.department = dto.department.trim();
  if (dto.costCenterId !== undefined) patch.costCenterId = dto.costCenterId;
  if (dto.description !== undefined) patch.description = dto.description.trim();
  if (dto.requirements !== undefined) patch.requirements = dto.requirements.trim();
  if (dto.location !== undefined) patch.location = dto.location.trim();
  if (dto.employmentType !== undefined) patch.employmentType = dto.employmentType;
  if (dto.status !== undefined) patch.status = dto.status;
  if (Object.keys(patch).length === 0) return null;
  return patch;
}

/** Build trimmed values for a new job opening from the create DTO. */
export function buildJobOpeningValues(dto: JobOpeningCreateDto, createdByUserId: string) {
  return {
    title: dto.title.trim(),
    department: dto.department?.trim() ?? null,
    costCenterId: dto.costCenterId ?? null,
    description: dto.description?.trim() ?? null,
    requirements: dto.requirements?.trim() ?? null,
    location: dto.location?.trim() ?? null,
    employmentType: (dto.employmentType ?? 'full_time') as EmploymentType,
    createdByUserId,
  };
}

@ApiTags('recruitment/job-openings')
@ApiBearerAuth()
@RequiresRoute('admin.jobOpenings')
@Controller('recruitment/job-openings')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
@Roles('hr', 'system_admin')
export class JobOpeningsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  @ApiQuery({ name: 'status', required: false, enum: JOB_OPENING_STATUSES })
  async list(@Query('status') status?: string) {
    const rows = await this.db
      .select({
        id: jobOpenings.id,
        title: jobOpenings.title,
        department: jobOpenings.department,
        costCenterId: jobOpenings.costCenterId,
        description: jobOpenings.description,
        requirements: jobOpenings.requirements,
        location: jobOpenings.location,
        employmentType: jobOpenings.employmentType,
        status: jobOpenings.status,
        createdByUserId: jobOpenings.createdByUserId,
        createdAt: jobOpenings.createdAt,
        updatedAt: jobOpenings.updatedAt,
        candidateCount: sql<number>`(
          SELECT count(*)::int FROM candidates
          WHERE candidates.job_opening_id = ${jobOpenings.id}
        )`,
      })
      .from(jobOpenings)
      .where(status ? eq(jobOpenings.status, status as JobOpeningStatus) : undefined)
      .orderBy(desc(jobOpenings.createdAt));
    return { jobOpenings: rows };
  }

  @Get(':id')
  async detail(@Param('id') id: string) {
    const [opening] = await this.db
      .select()
      .from(jobOpenings)
      .where(eq(jobOpenings.id, id))
      .limit(1);
    if (!opening) throw new NotFoundException('job opening not found');

    const linkedCandidates = await this.db
      .select()
      .from(candidates)
      .where(eq(candidates.jobOpeningId, id))
      .orderBy(desc(candidates.createdAt));

    return { jobOpening: opening, candidates: linkedCandidates };
  }

  @Post()
  async create(@Body() dto: JobOpeningCreateDto, @Request() req: { user: { id: string } }) {
    const values = buildJobOpeningValues(dto, extractUserId(req.user));
    const [row] = await this.db.insert(jobOpenings).values(values).returning();
    return { jobOpening: row };
  }

  @Patch(':id')
  async patch(@Param('id') id: string, @Body() dto: JobOpeningPatchDto) {
    const patch = buildJobOpeningPatch(dto);
    if (!patch) {
      throw new BadRequestException('no fields to update');
    }
    patch.updatedAt = new Date();

    const [row] = await this.db
      .update(jobOpenings)
      .set(patch)
      .where(eq(jobOpenings.id, id))
      .returning();
    if (!row) throw new NotFoundException('job opening not found');
    return { jobOpening: row };
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    const [row] = await this.db.delete(jobOpenings).where(eq(jobOpenings.id, id)).returning();
    if (!row) throw new NotFoundException('job opening not found');
    return { deleted: true };
  }
}
