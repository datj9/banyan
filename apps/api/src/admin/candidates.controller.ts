import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Req,
  Param,
  Query,
  UseGuards,
  Inject,
  NotFoundException,
  ServiceUnavailableException,
  ConflictException,
  BadRequestException,
  HttpStatus,
} from '@nestjs/common';
import { StructuredHttpException } from '@/common/errors/structured-http.exception';
import { isUniqueViolation, pgErrorCode, pgConstraintName } from '@/common/errors/pg-error';
import { ApiTags, ApiBearerAuth, ApiProperty, ApiQuery } from '@nestjs/swagger';
import type { Request } from 'express';
import { IsString, IsOptional, IsEmail, MaxLength, IsIn, IsUUID } from 'class-validator';
import { and, desc, eq, gte, lte, type SQL } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { candidates, candidateEvents, candidateFiles, cvSummaries } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';
import { appendCandidateEvent } from '@/recruitment/candidate-events';
import { isRecruitmentLifecycleV2Enabled } from '@/recruitment/feature-flags';
import { SalaryAuditService } from '@/payroll/audit.service';
import { auditEvent } from '@/payroll/audit-context';

const CANDIDATE_STAGES = [
  'new',
  'interviewing',
  'offer_sent',
  'offer_accepted',
  'offer_declined',
  'hired',
  'rejected',
  'withdrawn',
] as const;
type CandidateStage = (typeof CANDIDATE_STAGES)[number];
type CandidateTransaction = Parameters<Parameters<Db['transaction']>[0]>[0];

interface AuthedRequest extends Request {
  user: { id: string; email: string; role: string };
}

export class CandidateCreateDto {
  @ApiProperty()
  @IsString()
  @MaxLength(200)
  fullName!: string;

  @ApiProperty()
  @IsEmail()
  email!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  phone?: string;

  @ApiProperty()
  @IsString()
  @MaxLength(200)
  positionApplied!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  jobOpeningId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  source?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(2_000)
  notes?: string;
}

export class CandidatePatchDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  fullName?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  phone?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  positionApplied?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  jobOpeningId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  source?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(2_000)
  notes?: string;
}

export class CandidateStagePatchDto {
  @ApiProperty({ enum: CANDIDATE_STAGES })
  @IsString()
  @IsIn(CANDIDATE_STAGES)
  stage!: CandidateStage;
}

@ApiTags('admin/candidates')
@ApiBearerAuth()
@RequiresRoute('admin.candidates')
@Controller('admin/candidates')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
@Roles('hr', 'system_admin')
export class CandidatesController {
  constructor(
    @Inject(DB) private readonly db: Db,
    // HR-42: reading candidate PII (name/email/phone) must leave an audit
    // trail, matching the candidate-file read path which already logs
    // `candidate_pii`. Fail-closed — a read that can't be logged aborts.
    private readonly audit: SalaryAuditService,
  ) {}

  @Get()
  @ApiQuery({ name: 'stage', required: false, enum: CANDIDATE_STAGES })
  @ApiQuery({
    name: 'startDate',
    required: false,
    type: String,
    description: 'ISO date (YYYY-MM-DD) — inclusive lower bound on createdAt',
  })
  @ApiQuery({
    name: 'endDate',
    required: false,
    type: String,
    description: 'ISO date (YYYY-MM-DD) — inclusive upper bound on createdAt',
  })
  async list(
    @Req() req: AuthedRequest,
    @Query('stage') stage?: string,
    @Query('startDate') startDateRaw?: string,
    @Query('endDate') endDateRaw?: string,
  ) {
    assertRecruitmentLifecycleV2Enabled();
    const stageFilter = parseCandidateStage(stage);

    const conditions: (SQL | undefined)[] = [];
    if (stageFilter) conditions.push(eq(candidates.stage, stageFilter));

    if (startDateRaw) {
      const startDate = parseDate(startDateRaw);
      if (startDate) conditions.push(gte(candidates.createdAt, startDate));
    }

    if (endDateRaw) {
      const endDate = parseDate(endDateRaw);
      if (endDate) conditions.push(lte(candidates.createdAt, endDate));
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const rows = await this.db
      .select()
      .from(candidates)
      .where(whereClause)
      .orderBy(desc(candidates.createdAt));

    // Fail-closed: one row for the bulk candidate-PII read ('*' = wildcard).
    await this.audit.record(
      auditEvent(req, {
        employeeId: '*',
        category: 'candidate_pii',
        fieldName: 'candidate',
        action: 'read',
        reasonCode: stageFilter ? `candidate_roster_${stageFilter}` : 'candidate_roster',
      }),
    );

    return { candidates: rows };
  }

  @Get(':id')
  async detail(@Req() req: AuthedRequest, @Param('id') id: string) {
    assertRecruitmentLifecycleV2Enabled();
    const [candidate] = await this.db
      .select()
      .from(candidates)
      .where(eq(candidates.id, id))
      .limit(1);
    if (!candidate) throw new NotFoundException('candidate not found');

    const files = await this.db
      .select()
      .from(candidateFiles)
      .where(eq(candidateFiles.candidateId, id))
      .orderBy(desc(candidateFiles.uploadedAt));

    const [latestSummary] = await this.db
      .select()
      .from(cvSummaries)
      .where(eq(cvSummaries.candidateId, id))
      .orderBy(desc(cvSummaries.createdAt))
      .limit(1);

    // Fail-closed: log the single-candidate PII read before returning it.
    await this.audit.record(
      auditEvent(req, {
        employeeId: id,
        category: 'candidate_pii',
        fieldName: 'candidate',
        action: 'read',
        reasonCode: 'candidate_detail',
      }),
    );

    return { candidate, files, latestSummary: latestSummary ?? null };
  }

  @Get(':id/events')
  async events(@Param('id') id: string) {
    assertRecruitmentLifecycleV2Enabled();
    const [candidate] = await this.db
      .select({ id: candidates.id })
      .from(candidates)
      .where(eq(candidates.id, id))
      .limit(1);
    if (!candidate) throw new NotFoundException('candidate not found');

    const events = await this.db
      .select()
      .from(candidateEvents)
      .where(eq(candidateEvents.candidateId, id))
      .orderBy(desc(candidateEvents.occurredAt));

    return { events };
  }

  @Post()
  async create(@Req() req: AuthedRequest, @Body() dto: CandidateCreateDto) {
    assertRecruitmentLifecycleV2Enabled();

    const normalizedJobOpeningId = normalizeJobOpeningId(dto.jobOpeningId);

    try {
      const row = await this.db.transaction(async (tx: CandidateTransaction) => {
        const [candidate] = await tx
          .insert(candidates)
          .values({
            fullName: dto.fullName.trim(),
            email: dto.email.toLowerCase().trim(),
            phone: dto.phone?.trim() ?? null,
            positionApplied: dto.positionApplied.trim(),
            jobOpeningId: normalizedJobOpeningId,
            source: dto.source?.trim() ?? null,
            notes: dto.notes?.trim() ?? null,
          })
          .returning();

        if (!candidate) throw new BadRequestException('failed to create candidate');

        await appendCandidateEvent(tx, {
          candidateId: candidate.id,
          eventType: 'created',
          toStage: candidate.stage,
          actorUserId: req.user.id,
          payload: { source: candidate.source },
        });

        return candidate;
      });

      return { candidate: row };
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException(`candidate with email "${dto.email}" already exists`);
      }
      throw mapCandidateCreateDbError(err);
    }
  }

  @Patch(':id')
  async patch(@Param('id') id: string, @Body() dto: CandidatePatchDto) {
    assertRecruitmentLifecycleV2Enabled();

    const patch: Record<string, unknown> = {};
    if (dto.fullName !== undefined) patch.fullName = dto.fullName.trim();
    if (dto.email !== undefined) patch.email = dto.email.toLowerCase().trim();
    if (dto.phone !== undefined) patch.phone = dto.phone.trim();
    if (dto.positionApplied !== undefined) patch.positionApplied = dto.positionApplied.trim();
    if (dto.jobOpeningId !== undefined) patch.jobOpeningId = dto.jobOpeningId || null;
    if (dto.source !== undefined) patch.source = dto.source.trim();
    if (dto.notes !== undefined) patch.notes = dto.notes.trim();
    if (Object.keys(patch).length === 0) {
      throw new BadRequestException('no fields to update');
    }
    patch.updatedAt = new Date();

    try {
      const [row] = await this.db
        .update(candidates)
        .set(patch)
        .where(eq(candidates.id, id))
        .returning();
      if (!row) throw new NotFoundException('candidate not found');
      return { candidate: row };
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException(`email "${dto.email}" already taken`);
      }
      throw err;
    }
  }

  @Patch(':id/stage')
  async updateStage(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() dto: CandidateStagePatchDto,
  ) {
    assertRecruitmentLifecycleV2Enabled();

    const row = await this.db.transaction(async (tx: CandidateTransaction) => {
      const [existingCandidate] = await tx
        .select()
        .from(candidates)
        .where(eq(candidates.id, id))
        .limit(1);
      if (!existingCandidate) throw new NotFoundException('candidate not found');

      const [candidate] = await tx
        .update(candidates)
        .set({ stage: dto.stage, updatedAt: new Date() })
        .where(eq(candidates.id, id))
        .returning();
      if (!candidate) throw new NotFoundException('candidate not found');

      await appendCandidateEvent(tx, {
        candidateId: candidate.id,
        eventType: 'stage_changed',
        fromStage: existingCandidate.stage,
        toStage: candidate.stage,
        actorUserId: req.user.id,
      });

      return candidate;
    });

    return { candidate: row };
  }
}

function parseCandidateStage(stage: string | undefined): CandidateStage | undefined {
  if (stage === undefined) return undefined;
  if (!isCandidateStage(stage)) {
    throw new BadRequestException(`invalid stage: ${stage}`);
  }
  return stage;
}

function parseDate(raw: string | undefined): Date | null {
  if (!raw) return null;
  const parsed = new Date(raw + 'T00:00:00.000Z');
  return isNaN(parsed.getTime()) ? null : parsed;
}

function isCandidateStage(stage: string): stage is CandidateStage {
  return CANDIDATE_STAGES.includes(stage as CandidateStage);
}

function assertRecruitmentLifecycleV2Enabled(): void {
  if (!isRecruitmentLifecycleV2Enabled()) {
    throw new ServiceUnavailableException('recruitment lifecycle v2 is disabled');
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeJobOpeningId(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  if (!UUID_RE.test(trimmed)) {
    throw invalidJobOpening('jobOpeningId is not a valid UUID');
  }
  return trimmed;
}

function mapCandidateCreateDbError(err: unknown): Error {
  const code = pgErrorCode(err);
  if (code === '22P02') {
    return invalidJobOpening('jobOpeningId is not a valid UUID');
  }
  if (code === '23503') {
    const constraint = pgConstraintName(err) ?? '';
    if (constraint.includes('job_opening')) {
      return invalidJobOpening('jobOpeningId does not reference an existing job opening');
    }
    if (constraint.includes('actor_user')) {
      return new StructuredHttpException({
        status: HttpStatus.BAD_REQUEST,
        error: 'Bad Request',
        message: 'authenticated user does not exist',
        code: 'RECRUIT_INVALID_ACTOR',
        field: 'actorUserId',
      });
    }
    return new StructuredHttpException({
      status: HttpStatus.BAD_REQUEST,
      error: 'Bad Request',
      message: 'referenced record does not exist',
      code: 'RECRUIT_INVALID_REFERENCE',
    });
  }
  if (code === '42P01') {
    return new StructuredHttpException({
      status: HttpStatus.SERVICE_UNAVAILABLE,
      error: 'Service Unavailable',
      message: 'recruitment schema is not ready',
      code: 'RECRUIT_SCHEMA_NOT_READY',
    });
  }
  return err instanceof Error ? err : new Error(String(err));
}

function invalidJobOpening(message: string): StructuredHttpException {
  return new StructuredHttpException({
    status: HttpStatus.BAD_REQUEST,
    error: 'Bad Request',
    message,
    code: 'RECRUIT_INVALID_JOB_OPENING',
    field: 'jobOpeningId',
  });
}
