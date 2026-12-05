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
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiProperty, ApiQuery } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsUUID,
  IsISO8601,
  IsInt,
  Min,
  Max,
  IsIn,
  IsArray,
  ArrayMaxSize,
  MaxLength,
} from 'class-validator';
import { Req } from '@nestjs/common';
import type { Request } from 'express';
import { eq, and, gte, lte, desc } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { interviews, interviewInterviewers, interviewFeedback } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';

const INTERVIEW_TYPES = ['phone', 'video', 'onsite'] as const;
type InterviewType = (typeof INTERVIEW_TYPES)[number];

interface AuthedRequest extends Request {
  user: { id: string; email: string; role: string };
}

export class CreateInterviewDto {
  @ApiProperty()
  @IsUUID()
  candidateId!: string;

  @ApiProperty()
  @IsISO8601()
  scheduledAt!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  @Min(15)
  @Max(480)
  durationMinutes?: number;

  @ApiProperty({ enum: INTERVIEW_TYPES })
  @IsIn(INTERVIEW_TYPES)
  interviewType!: InterviewType;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  location?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(2_000)
  notes?: string;

  @ApiProperty({ type: [String], required: false })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('4', { each: true })
  interviewerIds?: string[];
}

export class PatchInterviewDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsISO8601()
  scheduledAt?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  @Min(15)
  @Max(480)
  durationMinutes?: number;

  @ApiProperty({ enum: INTERVIEW_TYPES, required: false })
  @IsOptional()
  @IsIn(INTERVIEW_TYPES)
  interviewType?: InterviewType;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  location?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(2_000)
  notes?: string;

  @ApiProperty({ type: [String], required: false })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('4', { each: true })
  interviewerIds?: string[];
}

@ApiTags('admin/interviews')
@ApiBearerAuth()
@RequiresRoute('admin.interviews')
@Controller('admin/interviews')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
@Roles('hr', 'system_admin')
export class InterviewsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  @ApiQuery({ name: 'candidateId', required: false })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  async list(
    @Query('candidateId') candidateId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const conditions = [];
    if (candidateId) conditions.push(eq(interviews.candidateId, candidateId));
    if (from) conditions.push(gte(interviews.scheduledAt, new Date(from)));
    if (to) conditions.push(lte(interviews.scheduledAt, new Date(to)));

    const rows = await this.db
      .select()
      .from(interviews)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(interviews.scheduledAt));

    return { interviews: rows };
  }

  @Get(':id')
  async detail(@Param('id') id: string) {
    const [interview] = await this.db
      .select()
      .from(interviews)
      .where(eq(interviews.id, id))
      .limit(1);
    if (!interview) throw new NotFoundException('interview not found');

    const interviewers = await this.db
      .select()
      .from(interviewInterviewers)
      .where(eq(interviewInterviewers.interviewId, id));

    const feedback = await this.db
      .select()
      .from(interviewFeedback)
      .where(eq(interviewFeedback.interviewId, id));

    return { interview, interviewers, feedback };
  }

  @Post()
  async create(@Req() req: AuthedRequest, @Body() dto: CreateInterviewDto) {
    const result = await this.db.transaction(async (tx) => {
      const rows = await tx
        .insert(interviews)
        .values({
          candidateId: dto.candidateId,
          scheduledAt: new Date(dto.scheduledAt),
          durationMinutes: dto.durationMinutes ?? 60,
          interviewType: dto.interviewType,
          location: dto.location?.trim() ?? null,
          notes: dto.notes?.trim() ?? null,
          createdByUserId: req.user.id,
        })
        .returning();
      const interview = rows[0]!;

      if (dto.interviewerIds && dto.interviewerIds.length > 0) {
        await tx
          .insert(interviewInterviewers)
          .values(dto.interviewerIds.map((userId) => ({ interviewId: interview.id, userId })));
      }

      return interview;
    });

    return { interview: result };
  }

  @Patch(':id')
  async reschedule(@Param('id') id: string, @Body() dto: PatchInterviewDto) {
    const patch: Record<string, unknown> = {};
    if (dto.scheduledAt !== undefined) patch.scheduledAt = new Date(dto.scheduledAt);
    if (dto.durationMinutes !== undefined) patch.durationMinutes = dto.durationMinutes;
    if (dto.interviewType !== undefined) patch.interviewType = dto.interviewType;
    if (dto.location !== undefined) patch.location = dto.location.trim();
    if (dto.notes !== undefined) patch.notes = dto.notes.trim();

    if (Object.keys(patch).length === 0 && !dto.interviewerIds) {
      throw new BadRequestException('no fields to update');
    }

    const result = await this.db.transaction(async (tx) => {
      const [interview] =
        Object.keys(patch).length > 0
          ? await tx
              .update(interviews)
              .set({ ...patch, updatedAt: new Date() })
              .where(eq(interviews.id, id))
              .returning()
          : await tx.select().from(interviews).where(eq(interviews.id, id)).limit(1);

      if (!interview) throw new NotFoundException('interview not found');

      if (dto.interviewerIds !== undefined) {
        const newInterviewerIds = dto.interviewerIds;
        await tx.delete(interviewInterviewers).where(eq(interviewInterviewers.interviewId, id));
        if (newInterviewerIds.length > 0) {
          await tx
            .insert(interviewInterviewers)
            .values(newInterviewerIds.map((userId) => ({ interviewId: id, userId })));
        }
      }

      return interview;
    });

    return { interview: result };
  }

  @Delete(':id')
  async cancel(@Param('id') id: string) {
    const [row] = await this.db.delete(interviews).where(eq(interviews.id, id)).returning();
    if (!row) throw new NotFoundException('interview not found');
    return { deleted: true };
  }
}
