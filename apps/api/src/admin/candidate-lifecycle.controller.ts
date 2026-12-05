import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Query,
  UseGuards,
  Inject,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
  HttpStatus,
  Req,
} from '@nestjs/common';
import { StructuredHttpException } from '@/common/errors/structured-http.exception';
import { ApiTags, ApiBearerAuth, ApiProperty } from '@nestjs/swagger';
import type { Request } from 'express';
import {
  IsString,
  IsOptional,
  IsArray,
  IsUUID,
  IsISO8601,
  IsInt,
  Min,
  Max,
  IsIn,
  ArrayMinSize,
  IsBoolean,
  ArrayMaxSize,
  MaxLength,
} from 'class-validator';
import { and, asc, desc, eq, inArray, ilike, or } from 'drizzle-orm';
import { sql } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import {
  candidates,
  candidateRoundSequence,
  interviewInterviewers,
  interviews,
  roundTypeTemplates,
  users,
  employees,
} from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';
import { appendCandidateEvent } from '@/recruitment/candidate-events';
import { isRecruitmentLifecycleV2Enabled } from '@/recruitment/feature-flags';
import type { AppRole } from '@/hr/roles.decorator';

const INTERVIEW_TYPES = ['phone', 'video', 'onsite'] as const;
type InterviewType = (typeof INTERVIEW_TYPES)[number];

// Roles that may be assigned to an interview panel. `interviewer` is the
// purpose-built role; HR/manager/director/system_admin are kept eligible so
// existing managers can sit on panels without re-tagging their accounts.
export const ELIGIBLE_INTERVIEWER_ROLES: ReadonlySet<AppRole> = new Set([
  'interviewer',
  'hr',
  'manager',
  'director',
  'system_admin',
]);

interface AuthedRequest extends Request {
  user: { id: string; email: string; role: AppRole };
}

export class MoveToInterviewingDto {
  @ApiProperty({ type: [String], description: 'Ordered template ids; duplicates rejected.' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @IsUUID('4', { each: true })
  templateIds!: string[];
}

export class ScheduleRoundDto {
  @ApiProperty()
  @IsISO8601()
  scheduledAt!: string;

  @ApiProperty({ required: false, minimum: 5, maximum: 480 })
  @IsOptional()
  @IsInt()
  @Min(5)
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

  @ApiProperty({ type: [String], description: 'Eligible interviewer user ids.' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @IsUUID('4', { each: true })
  interviewerUserIds!: string[];

  @ApiProperty({ required: false, minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  sequencePosition?: number;

  @ApiProperty({ required: false, description: 'Bypass the same-person guard.' })
  @IsOptional()
  @IsBoolean()
  force?: boolean;
}

function assertEnabled(): void {
  if (!isRecruitmentLifecycleV2Enabled()) {
    throw new ServiceUnavailableException('recruitment lifecycle v2 is disabled');
  }
}

@ApiTags('admin/candidate-lifecycle')
@ApiBearerAuth()
@RequiresRoute('admin.candidates')
@Controller('admin/candidates')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
@Roles('hr', 'system_admin')
export class CandidateLifecycleController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Post(':id/move-to-interviewing')
  @RequiresRoute('recruitment.candidate.moveToInterviewing')
  async moveToInterviewing(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() dto: MoveToInterviewingDto,
  ) {
    assertEnabled();
    const templateIds = dto.templateIds;
    if (new Set(templateIds).size !== templateIds.length) {
      throw new BadRequestException('templateIds must be unique');
    }

    const result = await this.db.transaction(async (tx) => {
      const [candidate] = await tx.select().from(candidates).where(eq(candidates.id, id)).limit(1);
      if (!candidate) throw new NotFoundException('candidate not found');
      if (candidate.stage !== 'new') {
        throw new ConflictException(
          `candidate stage must be 'new' to move to interviewing (got '${candidate.stage}')`,
        );
      }

      const templates = await tx
        .select()
        .from(roundTypeTemplates)
        .where(inArray(roundTypeTemplates.id, templateIds));
      if (templates.length !== templateIds.length) {
        throw new BadRequestException('one or more templateIds do not exist');
      }
      for (const tpl of templates) {
        if (tpl.archivedAt !== null) {
          throw new BadRequestException(`template "${tpl.name}" is archived`);
        }
      }

      // Preserve the caller's ordering — DB lookup may shuffle.
      const orderedTemplates = templateIds.map((tid) => {
        const found = templates.find((t) => t.id === tid)!;
        return found;
      });

      const sequenceRows = await tx
        .insert(candidateRoundSequence)
        .values(
          orderedTemplates.map((tpl, index) => ({
            candidateId: id,
            templateId: tpl.id,
            position: index + 1,
            templateName: tpl.name,
            templateDescription: tpl.description,
            templateExpectedMinutes: tpl.expectedMinutes,
          })),
        )
        .returning();

      const [updated] = await tx
        .update(candidates)
        .set({ stage: 'interviewing', updatedAt: new Date() })
        .where(eq(candidates.id, id))
        .returning();

      await appendCandidateEvent(tx, {
        candidateId: id,
        eventType: 'moved_to_interviewing',
        fromStage: 'new',
        toStage: 'interviewing',
        actorUserId: req.user.id,
        payload: { templateIds, sequenceCount: sequenceRows.length },
      });

      return { candidate: updated, sequence: sequenceRows };
    });

    return result;
  }

  @Get(':id/sequence')
  async listSequence(@Param('id') id: string) {
    assertEnabled();
    const rows = await this.db
      .select()
      .from(candidateRoundSequence)
      .where(eq(candidateRoundSequence.candidateId, id))
      .orderBy(asc(candidateRoundSequence.position));
    return { sequence: rows };
  }

  @Get(':id/rounds')
  async listRounds(@Param('id') id: string) {
    assertEnabled();
    const rows = await this.db
      .select()
      .from(interviews)
      .where(eq(interviews.candidateId, id))
      .orderBy(desc(interviews.scheduledAt));

    if (rows.length === 0) return { rounds: [] };

    const interviewIds = rows.map((r) => r.id);
    const panelRows = await this.db
      .select({
        interviewId: interviewInterviewers.interviewId,
        id: interviewInterviewers.id,
        userId: interviewInterviewers.userId,
        excusedAt: interviewInterviewers.excusedAt,
        excusedReason: interviewInterviewers.excusedReason,
        email: users.email,
        fullName: employees.fullName,
      })
      .from(interviewInterviewers)
      .innerJoin(users, eq(users.id, interviewInterviewers.userId))
      .leftJoin(employees, eq(employees.id, users.employeeId))
      .where(inArray(interviewInterviewers.interviewId, interviewIds));

    const panelByInterview = new Map<string, typeof panelRows>();
    for (const p of panelRows) {
      const list = panelByInterview.get(p.interviewId) ?? [];
      list.push(p);
      panelByInterview.set(p.interviewId, list);
    }

    return {
      rounds: rows.map((r) => ({
        ...r,
        panel: panelByInterview.get(r.id) ?? [],
      })),
    };
  }

  @Post(':id/rounds')
  @RequiresRoute('recruitment.candidate.scheduleRound')
  async scheduleRound(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() dto: ScheduleRoundDto,
  ) {
    assertEnabled();

    if (new Set(dto.interviewerUserIds).size !== dto.interviewerUserIds.length) {
      throw new BadRequestException('interviewerUserIds must be unique');
    }

    const result = await this.db.transaction(async (tx) => {
      const [candidate] = await tx.select().from(candidates).where(eq(candidates.id, id)).limit(1);
      if (!candidate) throw new NotFoundException('candidate not found');
      if (candidate.stage !== 'interviewing') {
        throw new ConflictException(
          `candidate stage must be 'interviewing' to schedule a round (got '${candidate.stage}')`,
        );
      }

      const panelUsers = await tx
        .select({ id: users.id, email: users.email, role: users.role })
        .from(users)
        .where(inArray(users.id, dto.interviewerUserIds));
      if (panelUsers.length !== dto.interviewerUserIds.length) {
        throw new BadRequestException('one or more interviewerUserIds do not exist');
      }
      for (const user of panelUsers) {
        if (!ELIGIBLE_INTERVIEWER_ROLES.has(user.role)) {
          throw new BadRequestException(
            `user ${user.email} has role '${user.role}' which is not interviewer-eligible`,
          );
        }
      }

      if (!dto.force) {
        const samePerson = panelUsers.find(
          (u) => u.email.toLowerCase() === candidate.email.toLowerCase(),
        );
        if (samePerson) {
          throw new StructuredHttpException({
            status: HttpStatus.CONFLICT,
            error: 'Conflict',
            message: `interviewer email ${samePerson.email} matches the candidate's email — pass force=true to override`,
            code: 'RECRUIT_INTERVIEWER_IS_CANDIDATE',
            field: 'interviewerUserIds',
            params: { overridable: true },
          });
        }
      }

      const [interview] = await tx
        .insert(interviews)
        .values({
          candidateId: id,
          scheduledAt: new Date(dto.scheduledAt),
          durationMinutes: dto.durationMinutes ?? 60,
          interviewType: dto.interviewType,
          location: dto.location?.trim() ?? null,
          notes: dto.notes?.trim() ?? null,
          createdByUserId: req.user.id,
          sequencePosition: dto.sequencePosition ?? null,
        })
        .returning();
      if (!interview) throw new BadRequestException('failed to create interview');

      await tx.insert(interviewInterviewers).values(
        dto.interviewerUserIds.map((userId) => ({
          interviewId: interview.id,
          userId,
        })),
      );

      await appendCandidateEvent(tx, {
        candidateId: id,
        eventType: 'round_scheduled',
        actorUserId: req.user.id,
        payload: {
          interviewId: interview.id,
          interviewerUserIds: dto.interviewerUserIds,
          sequencePosition: dto.sequencePosition ?? null,
          interviewType: dto.interviewType,
          forced: dto.force === true,
        },
      });

      return { interview, interviewerUserIds: dto.interviewerUserIds };
    });

    return result;
  }
}

// Eligible-interviewer typeahead. Returns user id + email + display name
// (employee.fullName when available) filtered to ELIGIBLE_INTERVIEWER_ROLES.
@ApiTags('admin/recruitment/eligible-interviewers')
@ApiBearerAuth()
@RequiresRoute('admin.candidates')
@Controller('admin/recruitment')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
@Roles('hr', 'system_admin')
export class EligibleInterviewersController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get('eligible-interviewers')
  async search(@Query('q') q?: string) {
    assertEnabled();
    const term = (q ?? '').trim();
    const roleFilter = inArray(users.role, Array.from(ELIGIBLE_INTERVIEWER_ROLES));

    const whereClause = term
      ? and(
          roleFilter,
          or(ilike(users.email, `%${term}%`), sql`(${employees.fullName} ILIKE ${`%${term}%`})`),
        )
      : roleFilter;

    const rows = await this.db
      .select({
        id: users.id,
        email: users.email,
        role: users.role,
        fullName: employees.fullName,
      })
      .from(users)
      .leftJoin(employees, eq(users.employeeId, employees.id))
      .where(whereClause)
      .limit(50);

    return { interviewers: rows };
  }
}

export function uniqueOrThrow<T>(values: T[], label: string): void {
  if (new Set(values).size !== values.length) {
    throw new BadRequestException(`${label} must be unique`);
  }
}

// Re-export type for downstream consumers that may need it.
export type { AppRole };
