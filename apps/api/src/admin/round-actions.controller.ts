/**
 * HR-only round actions (HR-18 slice 4): excuse missing interviewers,
 * mark pass/fail outcomes, cancel a round. All endpoints share the
 * admin.interviews route key (panel-shape management) but enforce
 * hr/system_admin via @Roles so panel interviewers can't escalate.
 *
 * The pass/fail outcome precondition is the highest-value rule: every
 * non-excused panel member must have submitted feedback AND at least one
 * feedback row must exist. The 409 surfaces the missing/excused panel ids
 * so the UI can render an actionable blocker.
 */
import {
  Body,
  Controller,
  Inject,
  Param,
  Post,
  Req,
  UseGuards,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
  HttpStatus,
} from '@nestjs/common';
import { StructuredHttpException } from '@/common/errors/structured-http.exception';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { and, eq } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import {
  interviewInterviewers,
  interviewFeedback,
  interviewRoundOutcomes,
  interviews,
} from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';
import { appendCandidateEvent } from '@/recruitment/candidate-events';
import { isRecruitmentLifecycleV2Enabled } from '@/recruitment/feature-flags';
import type { AppRole } from '@/hr/roles.decorator';

interface AuthedRequest extends Request {
  user: { id: string; email: string; role: AppRole };
}

function assertEnabled(): void {
  if (!isRecruitmentLifecycleV2Enabled()) {
    throw new ServiceUnavailableException('recruitment lifecycle v2 is disabled');
  }
}

const PASS_FAIL = ['passed', 'failed'] as const;
type PassFail = (typeof PASS_FAIL)[number];

export class ExcuseInterviewerDto {
  @ApiProperty()
  @IsUUID()
  userId!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason!: string;
}

export class MarkOutcomeDto {
  @ApiProperty({ enum: PASS_FAIL })
  @IsIn(PASS_FAIL)
  outcome!: PassFail;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class CancelRoundDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason!: string;
}

@ApiTags('admin/interviews/round-actions')
@ApiBearerAuth()
@RequiresRoute('admin.interviews')
@Controller('admin/interviews')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
@Roles('hr', 'system_admin')
export class RoundActionsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Post(':interviewId/excuse')
  async excuse(
    @Req() req: AuthedRequest,
    @Param('interviewId') interviewId: string,
    @Body() dto: ExcuseInterviewerDto,
  ) {
    assertEnabled();
    const reason = dto.reason.trim();
    if (reason.length === 0) {
      throw new BadRequestException('reason must be non-empty');
    }

    const result = await this.db.transaction(async (tx) => {
      const [interview] = await tx
        .select()
        .from(interviews)
        .where(eq(interviews.id, interviewId))
        .limit(1);
      if (!interview) throw new NotFoundException('interview not found');

      const [member] = await tx
        .select()
        .from(interviewInterviewers)
        .where(
          and(
            eq(interviewInterviewers.interviewId, interviewId),
            eq(interviewInterviewers.userId, dto.userId),
          ),
        )
        .limit(1);
      if (!member) throw new NotFoundException('user is not on this interview panel');
      if (member.excusedAt !== null) {
        throw new ConflictException('user is already excused');
      }

      const [updated] = await tx
        .update(interviewInterviewers)
        .set({
          excusedAt: new Date(),
          excusedByUserId: req.user.id,
          excusedReason: reason,
        })
        .where(eq(interviewInterviewers.id, member.id))
        .returning();

      await appendCandidateEvent(tx, {
        candidateId: interview.candidateId,
        eventType: 'feedback_excused',
        actorUserId: req.user.id,
        payload: { interviewId, excusedUserId: dto.userId, reason },
      });

      return updated;
    });

    return { panelMember: result };
  }

  @Post(':interviewId/outcome')
  async markOutcome(
    @Req() req: AuthedRequest,
    @Param('interviewId') interviewId: string,
    @Body() dto: MarkOutcomeDto,
  ) {
    assertEnabled();

    const result = await this.db.transaction(async (tx) => {
      const [interview] = await tx
        .select()
        .from(interviews)
        .where(eq(interviews.id, interviewId))
        .limit(1);
      if (!interview) throw new NotFoundException('interview not found');
      if (interview.roundOutcome !== 'pending') {
        throw new ConflictException(`round outcome already set to '${interview.roundOutcome}'`);
      }
      if (interview.cancelledAt !== null) {
        throw new ConflictException('cannot mark outcome on a cancelled round');
      }

      const panel = await tx
        .select()
        .from(interviewInterviewers)
        .where(eq(interviewInterviewers.interviewId, interviewId));
      const feedback = await tx
        .select()
        .from(interviewFeedback)
        .where(eq(interviewFeedback.interviewId, interviewId));

      const missing: string[] = [];
      for (const member of panel) {
        if (member.excusedAt !== null) continue;
        const hasFeedback = feedback.some((f) => f.interviewerUserId === member.userId);
        if (!hasFeedback) missing.push(member.userId);
      }
      if (missing.length > 0) {
        throw new StructuredHttpException({
          status: HttpStatus.CONFLICT,
          error: 'Conflict',
          message: 'pending feedback from one or more non-excused panel members',
          code: 'RECRUIT_FEEDBACK_INCOMPLETE',
          field: 'panel',
          params: { missing: missing.length },
        });
      }
      if (feedback.length === 0) {
        throw new StructuredHttpException({
          status: HttpStatus.CONFLICT,
          error: 'Conflict',
          message: 'no feedback submitted; at least one feedback row required',
          code: 'RECRUIT_FEEDBACK_EMPTY',
        });
      }

      const [outcomeRow] = await tx
        .insert(interviewRoundOutcomes)
        .values({
          interviewId,
          outcome: dto.outcome,
          decidedByUserId: req.user.id,
          notes: dto.notes?.trim() ?? null,
        })
        .returning();

      const [updatedInterview] = await tx
        .update(interviews)
        .set({ roundOutcome: dto.outcome, updatedAt: new Date() })
        .where(eq(interviews.id, interviewId))
        .returning();

      await appendCandidateEvent(tx, {
        candidateId: interview.candidateId,
        eventType: dto.outcome === 'passed' ? 'round_passed' : 'round_failed',
        actorUserId: req.user.id,
        payload: {
          interviewId,
          outcome: dto.outcome,
          missingPanelMembers: missing,
        },
      });

      return { interview: updatedInterview, outcome: outcomeRow, missing };
    });

    return result;
  }

  @Post(':interviewId/cancel')
  async cancel(
    @Req() req: AuthedRequest,
    @Param('interviewId') interviewId: string,
    @Body() dto: CancelRoundDto,
  ) {
    assertEnabled();
    const reason = dto.reason.trim();
    if (reason.length === 0) {
      throw new BadRequestException('reason must be non-empty');
    }

    const result = await this.db.transaction(async (tx) => {
      const [interview] = await tx
        .select()
        .from(interviews)
        .where(eq(interviews.id, interviewId))
        .limit(1);
      if (!interview) throw new NotFoundException('interview not found');
      if (interview.cancelledAt !== null) {
        throw new ConflictException('round is already cancelled');
      }

      const [updated] = await tx
        .update(interviews)
        .set({
          cancelledAt: new Date(),
          cancellationReason: reason,
          roundOutcome: 'cancelled',
          updatedAt: new Date(),
        })
        .where(eq(interviews.id, interviewId))
        .returning();

      await appendCandidateEvent(tx, {
        candidateId: interview.candidateId,
        eventType: 'round_cancelled',
        actorUserId: req.user.id,
        payload: { interviewId, reason },
      });

      return updated;
    });

    return { interview: result };
  }
}
