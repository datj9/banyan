/**
 * Offers controller (HR-18 slice 5).
 *
 * - POST /admin/candidates/:id/offer         — send a new offer
 * - POST /admin/candidates/:id/offer/accept  — HR records candidate acceptance
 * - POST /admin/candidates/:id/offer/decline — HR records candidate decline (reason required)
 * - GET  /admin/candidates/:id/offer         — fetch the current offer (download URL minted in slice 6)
 *
 * Send-offer gate: candidate.stage must be 'interviewing' AND every
 * snapshotted round in candidate_round_sequence must have a corresponding
 * interview with round_outcome = 'passed'. The 409 response carries
 * structured codes so the UI can render an actionable blocker.
 */
import {
  Body,
  Controller,
  Get,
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
import { ApiTags, ApiBearerAuth, ApiProperty } from '@nestjs/swagger';
import type { Request } from 'express';
import {
  IsString,
  IsNumber,
  IsOptional,
  IsISO8601,
  Min,
  MinLength,
  MaxLength,
  Matches,
} from 'class-validator';
import { Type } from 'class-transformer';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { Queue } from 'bullmq';
import { DB, type Db } from '@/db/db.module';
import {
  candidates,
  candidateRoundSequence,
  candidateFiles,
  interviews,
  offers,
} from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { CRYPTO_PROVIDER, type CryptoProvider } from '@/crypto/crypto.port';
import { SalaryAuditService } from '@/payroll/audit.service';
import { auditEvent } from '@/payroll/audit-context';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';
import { S3ClientService } from '@/common/s3-client.service';
import { appendCandidateEvent } from '@/recruitment/candidate-events';
import { isRecruitmentLifecycleV2Enabled } from '@/recruitment/feature-flags';
import { renderOfferLetterPdf } from '@/recruitment/offer-letter.pdf';
import {
  OFFER_DELIVERY_QUEUE,
  type OfferDeliveryJobData,
} from '@/recruitment/offer-delivery.tokens';
import type { AppRole } from '@/hr/roles.decorator';

interface AuthedRequest extends Request {
  user: { id: string; email: string; role: AppRole };
}

function assertEnabled(): void {
  if (!isRecruitmentLifecycleV2Enabled()) {
    throw new ServiceUnavailableException('recruitment lifecycle v2 is disabled');
  }
}

export class SendOfferDto {
  @ApiProperty({ minimum: 0 })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  salaryAmount!: number;

  @ApiProperty({ description: 'ISO 4217 (e.g. IDR, USD)' })
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  salaryCurrency!: string;

  @ApiProperty({ required: false, minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  bonusAmount?: number;

  @ApiProperty({ description: 'ISO 8601 date (yyyy-mm-dd)' })
  @IsISO8601()
  startDate!: string;
}

export class DeclineOfferDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason!: string;
}

@ApiTags('admin/offers')
@ApiBearerAuth()
@RequiresRoute('admin.offers')
@Controller('admin/candidates')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
@Roles('hr', 'system_admin')
export class OffersController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CRYPTO_PROVIDER) private readonly crypto: CryptoProvider,
    private readonly s3: S3ClientService,
    @Inject(OFFER_DELIVERY_QUEUE) private readonly queue: Queue<OfferDeliveryJobData>,
    // Required (HR-42 Phase 6): offer compensation reads/writes must always be auditable.
    private readonly audit: SalaryAuditService,
  ) {}

  /**
   * Decrypts an offer row's at-rest compensation ciphertext back into the
   * numeric { salaryAmount, bonusAmount } API shape, stripping the encrypted
   * columns + keyId. `null`/missing offers pass through unchanged.
   */
  private async presentOffer<
    T extends {
      salaryAmountEncrypted: string;
      bonusAmountEncrypted: string | null;
      keyId: string;
    },
  >(
    offer: T,
  ): Promise<
    Omit<T, 'salaryAmountEncrypted' | 'bonusAmountEncrypted' | 'keyId'> & {
      salaryAmount: number;
      bonusAmount: number | null;
    }
  > {
    const { salaryAmountEncrypted, bonusAmountEncrypted, keyId, ...rest } = offer;
    const salaryAmount = await this.crypto.decryptNumber('offer', salaryAmountEncrypted, keyId);
    const bonusAmount = bonusAmountEncrypted
      ? await this.crypto.decryptNumber('offer', bonusAmountEncrypted, keyId)
      : null;
    return { ...rest, salaryAmount, bonusAmount };
  }

  @Get(':id/offer')
  async detail(@Req() req: AuthedRequest, @Param('id') id: string) {
    assertEnabled();
    const [row] = await this.db.select().from(offers).where(eq(offers.candidateId, id)).limit(1);
    if (row) {
      // Fail-closed: returning a candidate's offer comp is an audited sensitive read.
      await this.audit.record(
        auditEvent(req, {
          employeeId: id,
          category: 'offer_comp',
          fieldName: 'offer',
          action: 'read',
          reasonCode: 'offer_view_candidate',
        }),
      );
    }
    return { offer: row ? await this.presentOffer(row) : null };
  }

  @Post(':id/offer')
  @RequiresRoute('recruitment.candidate.sendOffer')
  async send(@Req() req: AuthedRequest, @Param('id') id: string, @Body() dto: SendOfferDto) {
    assertEnabled();

    const [candidate] = await this.db
      .select()
      .from(candidates)
      .where(eq(candidates.id, id))
      .limit(1);
    if (!candidate) throw new NotFoundException('candidate not found');
    if (candidate.stage !== 'interviewing') {
      throw new ConflictException(
        `candidate stage must be 'interviewing' to send an offer (got '${candidate.stage}')`,
      );
    }

    // All snapshotted rounds must have at least one interview with outcome 'passed'.
    const sequence = await this.db
      .select()
      .from(candidateRoundSequence)
      .where(eq(candidateRoundSequence.candidateId, id));
    if (sequence.length === 0) {
      throw new StructuredHttpException({
        status: HttpStatus.CONFLICT,
        error: 'Conflict',
        message: 'candidate has no round sequence; move to interviewing first',
        code: 'RECRUIT_OFFER_NO_SEQUENCE',
      });
    }
    const rounds = await this.db
      .select({
        sequencePosition: interviews.sequencePosition,
        roundOutcome: interviews.roundOutcome,
      })
      .from(interviews)
      .where(eq(interviews.candidateId, id));
    const passedPositions = new Set(
      rounds
        .filter((r) => r.roundOutcome === 'passed' && r.sequencePosition !== null)
        .map((r) => r.sequencePosition!),
    );
    const missing = sequence.map((s) => s.position).filter((pos) => !passedPositions.has(pos));
    if (missing.length > 0) {
      throw new StructuredHttpException({
        status: HttpStatus.CONFLICT,
        error: 'Conflict',
        message: `cannot send offer: ${missing.length} round(s) not yet passed`,
        code: 'RECRUIT_OFFER_ROUNDS_PENDING',
        params: { pending: missing.length },
      });
    }

    const [existing] = await this.db
      .select({ id: offers.id })
      .from(offers)
      .where(eq(offers.candidateId, id))
      .limit(1);
    if (existing) {
      throw new ConflictException('an offer already exists for this candidate');
    }

    // Render + store the PDF before opening the transaction. PDF generation
    // and S3 upload are non-transactional; if either fails we surface a 500
    // and HR can retry without partial state.
    const pdf = await renderOfferLetterPdf({
      candidateFullName: candidate.fullName,
      positionApplied: candidate.positionApplied,
      salaryAmount: dto.salaryAmount,
      salaryCurrency: dto.salaryCurrency,
      bonusAmount: dto.bonusAmount ?? null,
      startDate: dto.startDate,
    });

    const bucket = process.env.S3_BUCKET ?? 'hr-receipts';
    const fileId = randomUUID();
    const key = `offers/${id}/${fileId}-offer.pdf`;
    await this.s3.client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: pdf,
        ContentType: 'application/pdf',
      }),
    );

    // Encrypt offer compensation at rest under one shared keyId. Bonus is
    // optional; its ciphertext is null when omitted.
    const salaryEnc = await this.crypto.encryptNumber('offer', dto.salaryAmount);
    const bonusCiphertext =
      dto.bonusAmount !== undefined
        ? (await this.crypto.encryptNumber('offer', dto.bonusAmount)).ciphertext
        : null;

    const result = await this.db.transaction(async (tx) => {
      const [offer] = await tx
        .insert(offers)
        .values({
          candidateId: id,
          salaryAmountEncrypted: salaryEnc.ciphertext,
          salaryCurrency: dto.salaryCurrency,
          bonusAmountEncrypted: bonusCiphertext,
          keyId: salaryEnc.keyId,
          startDate: dto.startDate,
          letterS3Bucket: bucket,
          letterS3Key: key,
          sentByUserId: req.user.id,
        })
        .returning();
      if (!offer) throw new BadRequestException('failed to create offer');

      await tx.insert(candidateFiles).values({
        candidateId: id,
        uploadedByUserId: req.user.id,
        kind: 'offer_letter',
        s3Bucket: bucket,
        s3Key: key,
        originalName: 'offer.pdf',
        contentType: 'application/pdf',
        sizeBytes: pdf.length,
      });

      const [updatedCandidate] = await tx
        .update(candidates)
        .set({ stage: 'offer_sent', updatedAt: new Date() })
        .where(eq(candidates.id, id))
        .returning();

      await appendCandidateEvent(tx, {
        candidateId: id,
        eventType: 'offer_sent',
        fromStage: 'interviewing',
        toStage: 'offer_sent',
        actorUserId: req.user.id,
        payload: {
          offerId: offer.id,
          salaryCurrency: dto.salaryCurrency,
          startDate: dto.startDate,
        },
      });

      return { offer, candidate: updatedCandidate };
    });

    // Fail-closed: the response echoes the offer comp, so sending is audited.
    await this.audit.record(
      auditEvent(req, {
        employeeId: id,
        category: 'offer_comp',
        fieldName: 'offer',
        action: 'write',
        reasonCode: 'offer_send_candidate',
      }),
    );

    // Enqueue mailer outside the transaction so a queue outage doesn't
    // roll back the user-visible state change (HR sees offer_sent
    // immediately; delivery flips to delivered/failed asynchronously).
    await this.queue.add('send-offer', {
      offerId: result.offer.id,
      candidateId: id,
      to: candidate.email,
      subject: `Offer of Employment — ${candidate.positionApplied}`,
      text: `Hi ${candidate.fullName},\n\nPlease find your offer letter attached.\n\n—\nHR`,
      letterS3Bucket: bucket,
      letterS3Key: key,
      candidateFullName: candidate.fullName,
    });

    return { offer: await this.presentOffer(result.offer), candidate: result.candidate };
  }

  @Post(':id/offer/accept')
  @RequiresRoute('recruitment.candidate.acceptOffer')
  async accept(@Req() req: AuthedRequest, @Param('id') id: string) {
    assertEnabled();
    const result = await this.transitionOffer(id, 'accept', null, req.user.id);
    // Fail-closed: the response echoes the offer comp, so the read is audited.
    await this.audit.record(
      auditEvent(req, {
        employeeId: id,
        category: 'offer_comp',
        fieldName: 'offer',
        action: 'read',
        reasonCode: 'offer_accept_candidate',
      }),
    );
    return { offer: await this.presentOffer(result.offer), candidate: result.candidate };
  }

  @Post(':id/offer/decline')
  @RequiresRoute('recruitment.candidate.declineOffer')
  async decline(@Req() req: AuthedRequest, @Param('id') id: string, @Body() dto: DeclineOfferDto) {
    assertEnabled();
    const reason = dto.reason.trim();
    if (reason.length === 0) {
      throw new BadRequestException('reason must be non-empty');
    }
    const result = await this.transitionOffer(id, 'decline', reason, req.user.id);
    // Fail-closed: the response echoes the offer comp, so the read is audited.
    await this.audit.record(
      auditEvent(req, {
        employeeId: id,
        category: 'offer_comp',
        fieldName: 'offer',
        action: 'read',
        reasonCode: 'offer_decline_candidate',
      }),
    );
    return { offer: await this.presentOffer(result.offer), candidate: result.candidate };
  }

  private async transitionOffer(
    id: string,
    action: 'accept' | 'decline',
    reason: string | null,
    actorUserId: string,
  ) {
    return this.db.transaction(async (tx) => {
      const [candidate] = await tx.select().from(candidates).where(eq(candidates.id, id)).limit(1);
      if (!candidate) throw new NotFoundException('candidate not found');
      if (candidate.stage !== 'offer_sent') {
        throw new ConflictException(
          `candidate stage must be 'offer_sent' to ${action} (got '${candidate.stage}')`,
        );
      }

      const [offer] = await tx.select().from(offers).where(eq(offers.candidateId, id)).limit(1);
      if (!offer) throw new NotFoundException('offer not found');

      const now = new Date();
      const targetStage = action === 'accept' ? 'offer_accepted' : 'offer_declined';
      const offerPatch =
        action === 'accept'
          ? { acceptedAt: now, updatedAt: now }
          : { declinedAt: now, declineReason: reason, updatedAt: now };

      const [updatedOffer] = await tx
        .update(offers)
        .set(offerPatch)
        .where(eq(offers.id, offer.id))
        .returning();
      if (!updatedOffer) throw new NotFoundException('offer not found');
      const [updatedCandidate] = await tx
        .update(candidates)
        .set({ stage: targetStage, updatedAt: now })
        .where(eq(candidates.id, id))
        .returning();
      await appendCandidateEvent(tx, {
        candidateId: id,
        eventType: action === 'accept' ? 'offer_accepted' : 'offer_declined',
        fromStage: 'offer_sent',
        toStage: targetStage,
        actorUserId,
        payload: action === 'decline' ? { reason } : {},
      });
      return { offer: updatedOffer, candidate: updatedCandidate };
    });
  }
}

// Re-export so the integration test can reference the precondition assertions.
export { assertEnabled };
