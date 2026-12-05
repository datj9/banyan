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
  ConflictException,
  ServiceUnavailableException,
  Request,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiProperty, ApiQuery } from '@nestjs/swagger';
import { IsString, IsOptional, MaxLength, MinLength, IsInt, Min, Max } from 'class-validator';
import { and, eq, isNull, desc, asc } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { roundTypeTemplates } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';
import { extractUserId } from '@/auth/extract-user-id';
import { isRecruitmentLifecycleV2Enabled } from '@/recruitment/feature-flags';

const NAME_MIN = 1;
const NAME_MAX = 200;
const MINUTES_MIN = 5;
const MINUTES_MAX = 480;

export class RoundTemplateCreateDto {
  @ApiProperty()
  @IsString()
  @MinLength(NAME_MIN)
  @MaxLength(NAME_MAX)
  name!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(2_000)
  description?: string;

  @ApiProperty({ minimum: MINUTES_MIN, maximum: MINUTES_MAX })
  @IsInt()
  @Min(MINUTES_MIN)
  @Max(MINUTES_MAX)
  expectedMinutes!: number;
}

export class RoundTemplatePatchDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MinLength(NAME_MIN)
  @MaxLength(NAME_MAX)
  name?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(2_000)
  description?: string;

  @ApiProperty({ required: false, minimum: MINUTES_MIN, maximum: MINUTES_MAX })
  @IsOptional()
  @IsInt()
  @Min(MINUTES_MIN)
  @Max(MINUTES_MAX)
  expectedMinutes?: number;
}

/** Build trimmed values for a new template from the create DTO. */
export function buildRoundTemplateValues(dto: RoundTemplateCreateDto, createdByUserId: string) {
  return {
    name: dto.name.trim(),
    description: dto.description?.trim() ?? null,
    expectedMinutes: dto.expectedMinutes,
    createdByUserId,
  };
}

/** Build a trimmed patch from the DTO. Returns null if no fields supplied. */
export function buildRoundTemplatePatch(
  dto: RoundTemplatePatchDto,
): Record<string, unknown> | null {
  const patch: Record<string, unknown> = {};
  if (dto.name !== undefined) patch.name = dto.name.trim();
  if (dto.description !== undefined) {
    patch.description = dto.description.trim() === '' ? null : dto.description.trim();
  }
  if (dto.expectedMinutes !== undefined) patch.expectedMinutes = dto.expectedMinutes;
  if (Object.keys(patch).length === 0) return null;
  return patch;
}

function assertEnabled(): void {
  if (!isRecruitmentLifecycleV2Enabled()) {
    throw new ServiceUnavailableException('recruitment lifecycle v2 is disabled');
  }
}

function isUniqueViolation(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  let current: unknown = err;
  for (let depth = 0; depth < 4; depth += 1) {
    if (typeof current !== 'object' || current === null) return false;
    if ('code' in current && (current as { code?: unknown }).code === '23505') {
      return true;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

@ApiTags('recruitment/round-templates')
@ApiBearerAuth()
@RequiresRoute('admin.roundTemplates')
@Controller('recruitment/round-templates')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
@Roles('hr', 'system_admin')
export class RoundTemplatesController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  @ApiQuery({ name: 'includeArchived', required: false, type: Boolean })
  async list(@Query('includeArchived') includeArchived?: string) {
    assertEnabled();
    const include = includeArchived === 'true';
    const rows = await this.db
      .select()
      .from(roundTypeTemplates)
      .where(include ? undefined : isNull(roundTypeTemplates.archivedAt))
      .orderBy(asc(roundTypeTemplates.name), desc(roundTypeTemplates.createdAt));
    return { roundTemplates: rows };
  }

  @Get(':id')
  async detail(@Param('id') id: string) {
    assertEnabled();
    const [row] = await this.db
      .select()
      .from(roundTypeTemplates)
      .where(eq(roundTypeTemplates.id, id))
      .limit(1);
    if (!row) throw new NotFoundException('round template not found');
    return { roundTemplate: row };
  }

  @Post()
  async create(@Body() dto: RoundTemplateCreateDto, @Request() req: { user: { id: string } }) {
    assertEnabled();
    const values = buildRoundTemplateValues(dto, extractUserId(req.user));
    try {
      const [row] = await this.db.insert(roundTypeTemplates).values(values).returning();
      return { roundTemplate: row };
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException('a template with this name already exists');
      }
      throw err;
    }
  }

  @Patch(':id')
  async patch(@Param('id') id: string, @Body() dto: RoundTemplatePatchDto) {
    assertEnabled();
    const patch = buildRoundTemplatePatch(dto);
    if (!patch) throw new BadRequestException('no fields to update');

    const [existing] = await this.db
      .select()
      .from(roundTypeTemplates)
      .where(eq(roundTypeTemplates.id, id))
      .limit(1);
    if (!existing) throw new NotFoundException('round template not found');
    if (existing.archivedAt !== null) {
      throw new ConflictException('archived templates cannot be edited');
    }

    patch.updatedAt = new Date();
    try {
      const [row] = await this.db
        .update(roundTypeTemplates)
        .set(patch)
        .where(and(eq(roundTypeTemplates.id, id), isNull(roundTypeTemplates.archivedAt)))
        .returning();
      if (!row) throw new NotFoundException('round template not found');
      return { roundTemplate: row };
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException('a template with this name already exists');
      }
      throw err;
    }
  }

  // Soft-delete: archive the template so existing snapshots stay intact.
  @Delete(':id')
  async archive(@Param('id') id: string) {
    assertEnabled();
    const now = new Date();
    const [row] = await this.db
      .update(roundTypeTemplates)
      .set({ archivedAt: now, updatedAt: now })
      .where(and(eq(roundTypeTemplates.id, id), isNull(roundTypeTemplates.archivedAt)))
      .returning();
    if (!row) {
      const [exists] = await this.db
        .select()
        .from(roundTypeTemplates)
        .where(eq(roundTypeTemplates.id, id))
        .limit(1);
      if (!exists) throw new NotFoundException('round template not found');
      throw new ConflictException('template is already archived');
    }
    return { roundTemplate: row };
  }
}
