import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  UseGuards,
  Inject,
  ConflictException,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiProperty } from '@nestjs/swagger';
import { IsString, IsOptional, IsInt, Min, Max, IsIn, MaxLength } from 'class-validator';
import { Req } from '@nestjs/common';
import { eq, and } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { interviewFeedback, interviewInterviewers, interviews } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';
import { appendCandidateEvent } from '@/recruitment/candidate-events';
import { AuthedRequest, hasEffectiveRole } from '@/common/effective-roles';

const RECOMMENDATIONS = ['hire', 'no_hire', 'maybe'] as const;
type Recommendation = (typeof RECOMMENDATIONS)[number];

export class SubmitFeedbackDto {
  @ApiProperty({ minimum: 1, maximum: 5 })
  @IsInt()
  @Min(1)
  @Max(5)
  rating!: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(2_000)
  strengths?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(2_000)
  weaknesses?: string;

  @ApiProperty({ enum: RECOMMENDATIONS })
  @IsIn(RECOMMENDATIONS)
  recommendation!: Recommendation;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(2_000)
  comments?: string;
}

@ApiTags('admin/interviews')
@ApiBearerAuth()
@RequiresRoute('admin.interviewFeedback')
@Controller('admin/interviews')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
@Roles('hr', 'system_admin', 'interviewer', 'manager', 'director')
export class InterviewFeedbackController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Post(':interviewId/feedback')
  async submit(
    @Req() req: AuthedRequest,
    @Param('interviewId') interviewId: string,
    @Body() dto: SubmitFeedbackDto,
  ) {
    const { interview, isHr } = await this.requireFeedbackAccess(req, interviewId);

    const existing = await this.db
      .select({ id: interviewFeedback.id })
      .from(interviewFeedback)
      .where(
        and(
          eq(interviewFeedback.interviewId, interviewId),
          eq(interviewFeedback.interviewerUserId, req.user.id),
        ),
      )
      .limit(1);

    const result = await this.db.transaction(async (tx) => {
      let row;
      if (existing.length > 0) {
        const [updated] = await tx
          .update(interviewFeedback)
          .set({
            rating: dto.rating,
            strengths: dto.strengths?.trim() ?? null,
            weaknesses: dto.weaknesses?.trim() ?? null,
            recommendation: dto.recommendation,
            comments: dto.comments?.trim() ?? null,
            submittedAt: new Date(),
          })
          .where(
            and(
              eq(interviewFeedback.interviewId, interviewId),
              eq(interviewFeedback.interviewerUserId, req.user.id),
            ),
          )
          .returning();
        row = updated;
      } else {
        try {
          const [inserted] = await tx
            .insert(interviewFeedback)
            .values({
              interviewId,
              interviewerUserId: req.user.id,
              rating: dto.rating,
              strengths: dto.strengths?.trim() ?? null,
              weaknesses: dto.weaknesses?.trim() ?? null,
              recommendation: dto.recommendation,
              comments: dto.comments?.trim() ?? null,
            })
            .returning();
          row = inserted;
        } catch (err) {
          if (isUniqueViolation(err)) {
            throw new ConflictException('feedback already submitted for this interview');
          }
          throw err;
        }
      }

      await appendCandidateEvent(tx, {
        candidateId: interview.candidateId,
        eventType: 'feedback_submitted',
        actorUserId: req.user.id,
        payload: {
          interviewId,
          recommendation: dto.recommendation,
          rating: dto.rating,
        },
      });

      return row;
    });

    return { feedback: result };
  }

  @Get(':interviewId/feedback')
  async list(@Req() req: AuthedRequest, @Param('interviewId') interviewId: string) {
    await this.requireFeedbackAccess(req, interviewId);

    const rows = await this.db
      .select()
      .from(interviewFeedback)
      .where(eq(interviewFeedback.interviewId, interviewId));
    return { feedback: rows };
  }

  private async requireFeedbackAccess(req: AuthedRequest, interviewId: string) {
    const [interview] = await this.db
      .select()
      .from(interviews)
      .where(eq(interviews.id, interviewId))
      .limit(1);
    if (!interview) throw new NotFoundException('interview not found');

    const isHr = hasEffectiveRole(req, 'hr', 'system_admin');
    if (isHr) return { interview, isHr };

    const [membership] = await this.db
      .select()
      .from(interviewInterviewers)
      .where(
        and(
          eq(interviewInterviewers.interviewId, interviewId),
          eq(interviewInterviewers.userId, req.user.id),
        ),
      )
      .limit(1);

    if (!membership) throw new ForbiddenException('caller is not on this interview panel');
    if (membership.excusedAt !== null) {
      throw new ForbiddenException('caller has been excused from this interview');
    }

    return { interview, isHr };
  }
}

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code: string }).code === '23505'
  );
}
