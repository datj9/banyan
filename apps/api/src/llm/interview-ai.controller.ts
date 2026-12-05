import {
  Controller,
  Post,
  Param,
  Body,
  UseGuards,
  Inject,
  Request,
  Logger,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiProperty } from '@nestjs/swagger';
import { Throttle, minutes } from '@nestjs/throttler';
import { IsString, IsOptional, IsInt, IsIn, Min, Max, MaxLength } from 'class-validator';
import { eq, desc } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { candidates, cvSummaries } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import {
  LlmService,
  INTERVIEW_CATEGORIES,
  type CvSummaryResult,
  type InterviewCategory,
} from '@/llm/llm.service';

class GenerateQuestionsDto {
  @ApiProperty({ example: 'technical', enum: INTERVIEW_CATEGORIES })
  @IsString()
  @IsIn(INTERVIEW_CATEGORIES)
  interviewType!: InterviewCategory;

  @ApiProperty({ example: 8, required: false })
  @IsOptional()
  @IsInt()
  @Min(3)
  @Max(20)
  count?: number;

  @ApiProperty({ example: 'Senior Backend Engineer', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  positionOverride?: string;
}

class ScoreFitDto {
  @ApiProperty({ example: 'We are looking for a Senior Backend Engineer with 5+ years...' })
  @IsString()
  @MaxLength(10_000)
  jobDescription!: string;

  @ApiProperty({ example: 'Senior Backend Engineer', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  positionOverride?: string;
}

@ApiTags('admin/candidates')
@ApiBearerAuth()
@Controller('admin/candidates')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('hr', 'system_admin')
export class InterviewAiController {
  private readonly logger = new Logger(InterviewAiController.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly llmService: LlmService,
  ) {}

  // Per-route rate limit on top of the global IP throttler — defence in depth
  // before the per-user LLM budget guard kicks in. Cheap interactive limit.
  @Throttle({ medium: { limit: 3, ttl: minutes(1) } })
  @Post(':candidateId/generate-interview-questions')
  async generateInterviewQuestions(
    @Param('candidateId') candidateId: string,
    @Body() dto: GenerateQuestionsDto,
    @Request() req: { user: { id: string } },
  ) {
    const userId = req.user.id;
    const { cvSummary, position } = await this.fetchCandidateWithSummary(
      candidateId,
      dto.positionOverride,
    );

    this.auditLlmCall('generate_interview_questions', userId, candidateId, {
      interviewType: dto.interviewType,
      count: dto.count ?? 8,
    });

    const result = await this.llmService.generateInterviewQuestions(
      userId,
      cvSummary,
      position,
      dto.interviewType,
      dto.count ?? 8,
    );

    return {
      candidateId,
      position,
      interviewType: dto.interviewType,
      modelUsed: await this.llmService.modelName(true),
      ...result,
    };
  }

  @Throttle({ medium: { limit: 3, ttl: minutes(1) } })
  @Post(':candidateId/score-fit')
  async scoreFit(
    @Param('candidateId') candidateId: string,
    @Body() dto: ScoreFitDto,
    @Request() req: { user: { id: string } },
  ) {
    const userId = req.user.id;
    const { cvSummary, position } = await this.fetchCandidateWithSummary(
      candidateId,
      dto.positionOverride,
    );

    this.auditLlmCall('score_fit', userId, candidateId, {
      jobDescriptionLength: dto.jobDescription.length,
    });

    const result = await this.llmService.scoreCandidateFit(
      userId,
      cvSummary,
      dto.jobDescription,
      position,
    );

    return {
      candidateId,
      position,
      modelUsed: await this.llmService.modelName(true),
      ...result,
    };
  }

  // Structured log line for ops/grep — no dedicated audit table for candidate
  // PII access yet. When one is added, switch this to a real audit write.
  private auditLlmCall(
    action: 'score_fit' | 'generate_interview_questions',
    actorId: string,
    candidateId: string,
    extra: Record<string, unknown>,
  ): void {
    this.logger.log({ event: 'llm_admin_call', action, actorId, candidateId, ...extra });
  }

  private async fetchCandidateWithSummary(
    candidateId: string,
    positionOverride: string | undefined,
  ): Promise<{ cvSummary: CvSummaryResult; position: string }> {
    const [candidate] = await this.db
      .select()
      .from(candidates)
      .where(eq(candidates.id, candidateId))
      .limit(1);

    if (!candidate) throw new NotFoundException('candidate not found');

    const position = (positionOverride ?? candidate.positionApplied ?? '').trim();
    if (!position) {
      throw new BadRequestException(
        'candidate has no positionApplied — pass positionOverride or set the candidate position first',
      );
    }

    const [summaryRow] = await this.db
      .select()
      .from(cvSummaries)
      .where(eq(cvSummaries.candidateId, candidateId))
      .orderBy(desc(cvSummaries.createdAt))
      .limit(1);

    if (!summaryRow || summaryRow.status !== 'completed') {
      throw new BadRequestException(
        'no completed CV summary found for this candidate — run /resummarize first',
      );
    }

    const cvSummary: CvSummaryResult = {
      keySkills: Array.isArray(summaryRow.keySkills) ? (summaryRow.keySkills as string[]) : [],
      experienceYears:
        typeof summaryRow.experienceYears === 'number' ? summaryRow.experienceYears : null,
      education: Array.isArray(summaryRow.education) ? summaryRow.education : [],
      languages: Array.isArray(summaryRow.languages) ? (summaryRow.languages as string[]) : [],
      achievements: Array.isArray(summaryRow.achievements)
        ? (summaryRow.achievements as string[])
        : [],
      rawSummary: summaryRow.rawSummary ?? '',
    };

    return { cvSummary, position };
  }
}
