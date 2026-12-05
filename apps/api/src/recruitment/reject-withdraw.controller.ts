/**
 * Reject + Withdraw controller (HR-18 slice 7).
 *
 * - POST /admin/candidates/:id/reject   — generates and sends a reject letter
 * - POST /admin/candidates/:id/withdraw — records candidate withdrawal with reason
 *
 * Reject gate: server allows when any round.round_outcome = 'failed' OR HR
 * supplies a non-empty `overrideReason`. The override reason is recorded in
 * the audit event but never rendered into the candidate-facing PDF.
 *
 * Withdraw gate: only non-terminal stages are eligible
 * (new | interviewing | offer_sent | offer_accepted | offer_declined).
 * Terminal stages (hired | rejected | withdrawn) return 409.
 *
 * Both endpoints reuse the slice 5 PDF/S3/mailer/candidate-files patterns.
 */
import {
  Body,
  Controller,
  Inject,
  Logger,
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
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { DB, type Db } from '@/db/db.module';
import { candidates, candidateFiles, interviews } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';
import { S3ClientService } from '@/common/s3-client.service';
import { EmailService } from '@/cron/email.service';
import { NotificationGateService } from '@/notifications/notification-gate.service';
import { appendCandidateEvent } from '@/recruitment/candidate-events';
import { isRecruitmentLifecycleV2Enabled } from '@/recruitment/feature-flags';
import { renderRejectLetterPdf } from '@/recruitment/reject-letter.pdf';
import type { AppRole } from '@/hr/roles.decorator';

const REJECT_NOTIFICATION_KEY = 'candidate_reject';

interface AuthedRequest extends Request {
  user: { id: string; email: string; role: AppRole };
}

// Stages a candidate must be in to be eligible for withdraw. Mirrored on the
// frontend to disable the button before the user clicks.
export const WITHDRAW_ELIGIBLE_STAGES = new Set([
  'new',
  'interviewing',
  'offer_sent',
  'offer_accepted',
  'offer_declined',
]);

// Stages from which reject is allowed. `hired`/`withdrawn`/`rejected` are
// terminal; `offer_accepted` rejecting an accepted offer is a separate
// withdraw-and-reject flow we don't support yet.
export const REJECT_ELIGIBLE_STAGES = new Set([
  'new',
  'interviewing',
  'offer_sent',
  'offer_declined',
]);

function assertEnabled(): void {
  if (!isRecruitmentLifecycleV2Enabled()) {
    throw new ServiceUnavailableException('recruitment lifecycle v2 is disabled');
  }
}

export class RejectCandidateDto {
  @ApiProperty({
    required: false,
    description:
      'Required only when no round has failed. Stored in the audit event payload — never rendered into the letter.',
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  overrideReason?: string;
}

export class WithdrawCandidateDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason!: string;
}

@ApiTags('admin/candidate-exit')
@ApiBearerAuth()
@RequiresRoute('admin.candidates')
@Controller('admin/candidates')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
@Roles('hr', 'system_admin')
export class RejectWithdrawController {
  private readonly logger = new Logger(RejectWithdrawController.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly s3: S3ClientService,
    private readonly email: EmailService,
    private readonly notificationGate: NotificationGateService,
  ) {}

  @Post(':id/reject')
  @RequiresRoute('recruitment.candidate.reject')
  async reject(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() dto: RejectCandidateDto,
  ) {
    assertEnabled();

    const [candidate] = await this.db
      .select()
      .from(candidates)
      .where(eq(candidates.id, id))
      .limit(1);
    if (!candidate) throw new NotFoundException('candidate not found');
    if (!REJECT_ELIGIBLE_STAGES.has(candidate.stage)) {
      throw new ConflictException(
        `cannot reject from stage '${candidate.stage}' (already terminal)`,
      );
    }

    const overrideReason = dto.overrideReason?.trim();
    const rounds = await this.db
      .select({ roundOutcome: interviews.roundOutcome })
      .from(interviews)
      .where(eq(interviews.candidateId, id));
    const hasFailedRound = rounds.some((row) => row.roundOutcome === 'failed');

    if (!hasFailedRound && !overrideReason) {
      throw new StructuredHttpException({
        status: HttpStatus.CONFLICT,
        error: 'Conflict',
        message: 'reject requires either a failed round or an explicit override reason',
        code: 'RECRUIT_REJECT_NEEDS_OVERRIDE',
        field: 'overrideReason',
      });
    }

    // Render + upload PDF outside the txn (same pattern as offers controller).
    const pdf = await renderRejectLetterPdf({
      candidateFullName: candidate.fullName,
      positionApplied: candidate.positionApplied,
    });
    const bucket = process.env.S3_BUCKET ?? 'hr-receipts';
    const fileId = randomUUID();
    const key = `rejects/${id}/${fileId}-reject.pdf`;
    await this.s3.client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: pdf,
        ContentType: 'application/pdf',
      }),
    );

    const result = await this.db.transaction(async (tx) => {
      await tx.insert(candidateFiles).values({
        candidateId: id,
        uploadedByUserId: req.user.id,
        kind: 'reject_letter',
        s3Bucket: bucket,
        s3Key: key,
        originalName: 'reject.pdf',
        contentType: 'application/pdf',
        sizeBytes: pdf.length,
      });

      const [updated] = await tx
        .update(candidates)
        .set({ stage: 'rejected', updatedAt: new Date() })
        .where(eq(candidates.id, id))
        .returning();

      await appendCandidateEvent(tx, {
        candidateId: id,
        eventType: 'rejected',
        fromStage: candidate.stage,
        toStage: 'rejected',
        actorUserId: req.user.id,
        payload: {
          hasFailedRound,
          overrideReason: overrideReason ?? null,
        },
      });

      return { candidate: updated };
    });

    // Fire the email after the transaction commits. Failures are logged by
    // EmailService — we don't roll back the rejection on a mail outage.
    // Gate check: skip email (no PII in suppressed log) but still return success.
    const isEmailEnabled = await this.notificationGate.isEnabled(REJECT_NOTIFICATION_KEY);
    if (!isEmailEnabled) {
      this.logger.log({ event: 'notification_suppressed', key: REJECT_NOTIFICATION_KEY });
    } else {
      await this.email.send({
        to: candidate.email,
        subject: `Update on your application — ${candidate.positionApplied}`,
        text: `Hi ${candidate.fullName},\n\nPlease see the attached letter regarding your application.\n\n—\nHR`,
        attachments: [
          {
            filename: `reject-${candidate.fullName.replace(/[^a-zA-Z0-9._-]/g, '_')}.pdf`,
            content: pdf,
            contentType: 'application/pdf',
          },
        ],
      });
    }

    return result;
  }

  @Post(':id/withdraw')
  @RequiresRoute('recruitment.candidate.withdraw')
  async withdraw(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() dto: WithdrawCandidateDto,
  ) {
    assertEnabled();
    const reason = dto.reason.trim();
    if (reason.length === 0) {
      throw new BadRequestException('reason must be non-empty');
    }

    const result = await this.db.transaction(async (tx) => {
      const [candidate] = await tx.select().from(candidates).where(eq(candidates.id, id)).limit(1);
      if (!candidate) throw new NotFoundException('candidate not found');
      if (!WITHDRAW_ELIGIBLE_STAGES.has(candidate.stage)) {
        throw new ConflictException(`cannot withdraw from terminal stage '${candidate.stage}'`);
      }

      const [updated] = await tx
        .update(candidates)
        .set({ stage: 'withdrawn', updatedAt: new Date() })
        .where(eq(candidates.id, id))
        .returning();

      await appendCandidateEvent(tx, {
        candidateId: id,
        eventType: 'withdrawn',
        fromStage: candidate.stage,
        toStage: 'withdrawn',
        actorUserId: req.user.id,
        payload: { reason },
      });

      return { candidate: updated };
    });

    return result;
  }
}
