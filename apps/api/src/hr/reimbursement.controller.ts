import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  Req,
  UseGuards,
  HttpCode,
  HttpStatus,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Inject,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle, seconds } from '@nestjs/throttler';
import { and, desc, eq, sql } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import {
  reimbursementClaims,
  claimCategories,
  employees,
  costCenters,
  receiptFiles,
  salaryAccessLog,
  workflowInstances,
} from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import {
  CreateClaimDto,
  CreateExchangeRateDto,
  DecideDto,
  UpdateDraftDto,
  ResubmitClaimDto,
  PreviewPayoutDto,
} from '@/hr/dto';
import { ensureEmployee } from '@/hr/employee-context';
import { WorkflowService } from '@/workflow/workflow.service';
import { StructuredHttpException } from '@/common/errors/structured-http.exception';
import { REIMB_ERROR_CODES } from '@/common/errors/reimbursement-error-codes';
import { convertAmount, homeCurrency, REIMBURSEMENT_CURRENCIES } from '@/hr/fx-converter';
import { OpenExchangeRatesFxService } from '@/hr/openexchangerates-fx.service';
import { ExchangeRateService } from '@/hr/exchange-rate.service';
import { AuthedRequest, hasEffectiveRole } from '@/common/effective-roles';
import { canViewRequestAsApproverOrFinance } from '@/common/approver-scope';

@ApiTags('reimbursement')
@ApiBearerAuth()
@Controller('reimbursement')
@UseGuards(JwtAuthGuard, RolesGuard)
export class ReimbursementController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly wf: WorkflowService,
    private readonly oxrFx: OpenExchangeRatesFxService,
    private readonly exchangeRateService: ExchangeRateService,
  ) {}

  @Get()
  async listMine(@Req() req: AuthedRequest) {
    const emp = await ensureEmployee(this.db, req.user.email);
    const rows = await this.db
      .select()
      .from(reimbursementClaims)
      .where(eq(reimbursementClaims.employeeId, emp.id))
      .orderBy(desc(reimbursementClaims.submittedAt));
    return { claims: rows };
  }

  @Post()
  async create(@Req() req: AuthedRequest, @Body() dto: CreateClaimDto) {
    const emp = await ensureEmployee(this.db, req.user.email);
    const [cat] = await this.db
      .select({ code: claimCategories.code })
      .from(claimCategories)
      .where(and(eq(claimCategories.code, dto.category), eq(claimCategories.active, true)))
      .limit(1);
    if (!cat) throw new BadRequestException(`unknown or archived category "${dto.category}"`);

    // Resolve home currency; reject unknown country codes rather than silently
    // defaulting to IDR (which would produce incorrect financial data).
    const resolvedHomeCurrency = homeCurrency(emp.countryCode);
    if (resolvedHomeCurrency === null) {
      throw new StructuredHttpException({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        error: 'Unprocessable Entity',
        message: `No home currency configured for country code "${emp.countryCode}". Contact HR admin.`,
        code: REIMB_ERROR_CODES.HOME_CURRENCY_UNRESOLVED,
        params: { countryCode: emp.countryCode },
      });
    }

    const originalCurrency = dto.currency ?? resolvedHomeCurrency;
    if (!(REIMBURSEMENT_CURRENCIES as readonly string[]).includes(originalCurrency)) {
      throw new StructuredHttpException({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        error: 'Unprocessable Entity',
        message: `Currency "${originalCurrency}" is not supported. Use IDR, USD, or VND.`,
        code: REIMB_ERROR_CODES.CURRENCY_NOT_SUPPORTED,
        params: { currency: originalCurrency },
      });
    }

    const toCurrency = resolvedHomeCurrency;
    const claimDate = dto.claimDate ?? new Date().toISOString().slice(0, 10);

    return this.db.transaction(async (tx) => {
      const txDb = tx as unknown as Db;

      const fxResult = await convertAmount(
        txDb,
        dto.amountIdr,
        originalCurrency,
        toCurrency,
        claimDate,
        { fallbackService: this.oxrFx },
      );

      // Normalize to IDR for workflow template routing. Template thresholds
      // (e.g. amountIdr_gt: 5000000) are always expressed in IDR, so we need a
      // consistent IDR value regardless of employee country or submission currency.
      // Same-currency returns rate=1 so this is cheap for IDR-native employees.
      const workflowAmount = await convertAmount(
        txDb,
        fxResult.convertedAmount,
        toCurrency,
        'IDR',
        claimDate,
        { fallbackService: this.oxrFx },
      );

      const resolvedPayoutCurrency = dto.payoutCurrency ?? toCurrency;
      // Payout uses the same historical FX engine as convertedAmount so the
      // two columns always agree for a given claimDate. Falls through to the
      // OXR live-rate provider when no DB row exists for the pair on/before
      // claimDate; otherwise throws FX_RATE_MISSING (surfaced to the user
      // rather than silently substituting today's rate).
      const payoutResult = await convertAmount(
        txDb,
        dto.amountIdr,
        originalCurrency,
        resolvedPayoutCurrency,
        claimDate,
        { fallbackService: this.oxrFx },
      );

      const month = claimDate.slice(0, 7);
      const baseValues = {
        employeeId: emp.id,
        category: dto.category,
        // numeric(14,2) — Drizzle expects strings for numeric columns on write
        amountIdr: String(dto.amountIdr),
        currency: originalCurrency,
        description: dto.description,
        costCenterId: dto.costCenterId,
        vendor: dto.vendor,
        claimDate,
        rawOcrText: dto.rawOcrText,
        ocrConfidence: dto.ocrConfidence != null ? String(dto.ocrConfidence) : null,
        ocrSource: dto.ocrSource,
        requiresReview: dto.requiresReview ?? false,
        month,
        originalCurrency,
        originalAmount: String(dto.amountIdr),
        convertedCurrency: toCurrency,
        convertedAmount: String(fxResult.convertedAmount),
        exchangeRateId: fxResult.exchangeRateId,
        payoutAmount: String(payoutResult.convertedAmount),
        payoutCurrency: resolvedPayoutCurrency,
        workflowAmount: String(workflowAmount.convertedAmount),
        workflowCurrency: 'IDR',
      };

      if (dto.isDraft === true) {
        const [row] = await txDb
          .insert(reimbursementClaims)
          .values({ ...baseValues, status: 'draft' })
          .returning();
        return { claim: row, workflowInstanceId: null };
      }

      const [row] = await txDb
        .insert(reimbursementClaims)
        .values({ ...baseValues, status: 'pending' })
        .returning();
      const instance = await this.wf.startInstance({
        requestType: 'reimbursement',
        subjectId: row!.id,
        submittedByEmployeeId: emp.id,
        context: {
          // Pass IDR-normalized amount under the key 'amountIdr' so template
          // conditions (e.g. amountIdr_gt: 10000000) evaluate correctly.
          amountIdr: Math.round(workflowAmount.convertedAmount),
          category: dto.category,
        },
      });
      return { claim: row, workflowInstanceId: instance.instanceId };
    });
  }

  /**
   * POST /reimbursement/fx/preview-payout — authenticated users only.
   *
   * Uses the same historical-rate engine as create/submit, so the preview
   * matches what gets persisted. `asOfDate` defaults to today; pass the
   * claimDate from the form so the preview reflects the rate that will be
   * locked in at submission. FX_RATE_MISSING (422) bubbles up to the FE so
   * the form can show a clear "no rate" message instead of a blank field.
   */
  @Post('fx/preview-payout')
  @Throttle({ medium: { limit: 6, ttl: seconds(10) } })
  @HttpCode(200)
  async previewPayout(@Body() dto: PreviewPayoutDto) {
    const asOfDate = dto.asOfDate ?? new Date().toISOString().slice(0, 10);
    const result = await convertAmount(
      this.db,
      dto.originalAmount,
      dto.originalCurrency,
      dto.payoutCurrency,
      asOfDate,
      { fallbackService: this.oxrFx },
    );
    return {
      payoutAmount: result.convertedAmount,
      payoutCurrency: dto.payoutCurrency,
      asOfDate,
      exchangeRateId: result.exchangeRateId,
    };
  }

  @Get('admin/exchange-rates')
  @Roles('hr', 'system_admin')
  async listExchangeRates(
    @Query('fromCurrency') fromCurrency?: string,
    @Query('toCurrency') toCurrency?: string,
    @Query('effectiveDate') effectiveDate?: string,
  ) {
    // Back-compat alias. New callers should use GET /admin/exchange-rates
    // (see AdminExchangeRatesController). Kept so legacy clients pinned to
    // the reimbursement route prefix continue to work.
    return this.exchangeRateService.list({ fromCurrency, toCurrency, effectiveDate });
  }

  @Post('admin/exchange-rates')
  @HttpCode(HttpStatus.CREATED)
  @Roles('hr', 'system_admin')
  async createExchangeRate(@Req() req: AuthedRequest, @Body() dto: CreateExchangeRateDto) {
    return this.exchangeRateService.upsertManual(req.user.id, dto, req.ip ?? null);
  }

  @Put(':id')
  async updateDraft(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() dto: UpdateDraftDto,
  ) {
    const emp = await ensureEmployee(this.db, req.user.email);
    const [claim] = await this.db
      .select()
      .from(reimbursementClaims)
      .where(eq(reimbursementClaims.id, id))
      .limit(1);
    if (!claim) throw new NotFoundException();
    if (claim.status !== 'draft') throw new BadRequestException('only draft claims can be edited');
    if (claim.employeeId !== emp.id) throw new ForbiddenException('not your claim');

    const updates: Partial<typeof reimbursementClaims.$inferInsert> = {};
    if (dto.category !== undefined) updates.category = dto.category;
    if (dto.amountIdr !== undefined) updates.amountIdr = String(dto.amountIdr);
    if (dto.currency !== undefined) updates.currency = dto.currency;
    if (dto.description !== undefined) updates.description = dto.description;
    if (dto.costCenterId !== undefined) updates.costCenterId = dto.costCenterId;
    if (dto.vendor !== undefined) updates.vendor = dto.vendor;
    if (dto.claimDate !== undefined) {
      updates.claimDate = dto.claimDate;
      updates.month = dto.claimDate.slice(0, 7);
    }

    const [updated] = await this.db
      .update(reimbursementClaims)
      .set(updates)
      .where(eq(reimbursementClaims.id, id))
      .returning();
    return { claim: updated };
  }

  @Post(':id/submit')
  @HttpCode(200)
  async submitDraft(@Req() req: AuthedRequest, @Param('id') id: string) {
    const emp = await ensureEmployee(this.db, req.user.email);
    const [claim] = await this.db
      .select()
      .from(reimbursementClaims)
      .where(eq(reimbursementClaims.id, id))
      .limit(1);
    if (!claim) throw new NotFoundException();
    if (claim.status !== 'draft')
      throw new BadRequestException('only draft claims can be submitted');
    if (claim.employeeId !== emp.id) throw new ForbiddenException('not your claim');
    const amountNum = parseFloat(claim.amountIdr ?? '0');
    if (!Number.isFinite(amountNum) || amountNum <= 0)
      throw new BadRequestException('amount must be greater than 0');
    if (!claim.claimDate) throw new BadRequestException('claim date is required');

    const now = new Date();
    const month = claim.claimDate.slice(0, 7);

    // Recompute the full FX trail from the (possibly edited) draft values so
    // a draft sitting overnight doesn't keep yesterday's rate. Same engine,
    // same claimDate — convertedAmount and payoutAmount agree.
    const originalCurrency = claim.originalCurrency ?? claim.currency ?? 'IDR';
    const homeCcy = homeCurrency(emp.countryCode);
    if (homeCcy === null) {
      throw new StructuredHttpException({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        error: 'Unprocessable Entity',
        message: `No home currency configured for country code "${emp.countryCode}". Contact HR admin.`,
        code: REIMB_ERROR_CODES.HOME_CURRENCY_UNRESOLVED,
        params: { countryCode: emp.countryCode },
      });
    }
    const fxResult = await convertAmount(
      this.db,
      amountNum,
      originalCurrency,
      homeCcy,
      claim.claimDate,
      { fallbackService: this.oxrFx },
    );
    const workflowAmount = await convertAmount(
      this.db,
      fxResult.convertedAmount,
      homeCcy,
      'IDR',
      claim.claimDate,
      { fallbackService: this.oxrFx },
    );
    const resolvedPayoutCurrency = claim.payoutCurrency ?? homeCcy;
    const payoutResult = await convertAmount(
      this.db,
      amountNum,
      originalCurrency,
      resolvedPayoutCurrency,
      claim.claimDate,
      { fallbackService: this.oxrFx },
    );

    const [updated] = await this.db
      .update(reimbursementClaims)
      .set({
        status: 'pending',
        submittedAt: now,
        month,
        originalCurrency,
        originalAmount: String(amountNum),
        convertedCurrency: homeCcy,
        convertedAmount: String(fxResult.convertedAmount),
        exchangeRateId: fxResult.exchangeRateId,
        payoutAmount: String(payoutResult.convertedAmount),
        payoutCurrency: resolvedPayoutCurrency,
        workflowAmount: String(workflowAmount.convertedAmount),
        workflowCurrency: 'IDR',
      })
      .where(eq(reimbursementClaims.id, id))
      .returning();

    const instance = await this.wf.startInstance({
      requestType: 'reimbursement',
      subjectId: claim.id,
      submittedByEmployeeId: emp.id,
      context: {
        // Pass IDR-normalized amount under the key 'amountIdr' so template
        // conditions (e.g. amountIdr_gt: 10000000) evaluate correctly.
        amountIdr: Math.round(workflowAmount.convertedAmount),
        category: claim.category,
      },
    });
    return { claim: updated, workflowInstanceId: instance.instanceId };
  }

  @Delete(':id')
  @HttpCode(200)
  async deleteDraft(@Req() req: AuthedRequest, @Param('id') id: string) {
    const emp = await ensureEmployee(this.db, req.user.email);
    const [claim] = await this.db
      .select()
      .from(reimbursementClaims)
      .where(eq(reimbursementClaims.id, id))
      .limit(1);
    if (!claim) throw new NotFoundException();
    if (claim.status !== 'draft') throw new BadRequestException('only draft claims can be deleted');
    const isOwner = claim.employeeId === emp.id;
    const isAdmin = hasEffectiveRole(req, 'system_admin');
    if (!isOwner && !isAdmin) throw new ForbiddenException('not your claim');

    await this.db.delete(receiptFiles).where(eq(receiptFiles.claimId, id));
    await this.db.delete(reimbursementClaims).where(eq(reimbursementClaims.id, id));
    return { deleted: true };
  }

  @Post(':id/resubmit')
  @HttpCode(200)
  async resubmitClaim(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() dto: ResubmitClaimDto,
  ) {
    const emp = await ensureEmployee(this.db, req.user.email);

    return this.db.transaction(async (tx) => {
      const txDb = tx as unknown as Db;

      const [claim] = await txDb
        .select()
        .from(reimbursementClaims)
        .where(eq(reimbursementClaims.id, id))
        .limit(1);
      if (!claim) throw new NotFoundException();
      if (claim.status !== 'change_requested') {
        throw new BadRequestException('only change_requested claims can be resubmitted');
      }
      if (claim.employeeId !== emp.id) throw new ForbiddenException('not your claim');

      // Apply field updates from dto before resubmitting. Any change to
      // amount, currency, or claimDate invalidates the entire FX trail —
      // we recompute originalAmount, convertedAmount, payoutAmount, and
      // workflowAmount from scratch so the workflow engine receives a
      // self-consistent claim.
      const updates: Partial<typeof reimbursementClaims.$inferInsert> = {};
      let effectiveClaimDate: string | null = claim.claimDate;
      if (dto.amountIdr !== undefined) updates.amountIdr = String(dto.amountIdr);
      if (dto.currency !== undefined) updates.currency = dto.currency;
      if (dto.description !== undefined) updates.description = dto.description;
      if (dto.costCenterId !== undefined) updates.costCenterId = dto.costCenterId;
      if (dto.vendor !== undefined) updates.vendor = dto.vendor;
      if (dto.claimDate !== undefined) {
        updates.claimDate = dto.claimDate;
        updates.month = dto.claimDate.slice(0, 7);
        effectiveClaimDate = dto.claimDate;
      }

      // Resolve home currency for FX conversion.
      const homeCcy = homeCurrency(emp.countryCode);
      if (homeCcy === null) {
        throw new StructuredHttpException({
          status: HttpStatus.UNPROCESSABLE_ENTITY,
          error: 'Unprocessable Entity',
          message: `No home currency configured for country code "${emp.countryCode}". Contact HR admin.`,
          code: REIMB_ERROR_CODES.HOME_CURRENCY_UNRESOLVED,
          params: { countryCode: emp.countryCode },
        });
      }

      const [updatedClaim] = await txDb
        .update(reimbursementClaims)
        .set(updates)
        .where(eq(reimbursementClaims.id, id))
        .returning();

      if (!updatedClaim) throw new NotFoundException('claim not found after update');

      // Recompute the full FX trail from the post-update claim state.
      const resolvedClaimDate = effectiveClaimDate ?? new Date().toISOString().slice(0, 10);
      const effectiveAmount = parseFloat(updatedClaim.amountIdr ?? '0');
      const effectiveCurrency = updatedClaim.currency ?? 'IDR';
      const effectivePayoutCurrency = updatedClaim.payoutCurrency ?? homeCcy;

      const fxResult = await convertAmount(
        txDb,
        effectiveAmount,
        effectiveCurrency,
        homeCcy,
        resolvedClaimDate,
        { fallbackService: this.oxrFx },
      );
      const workflowAmount = await convertAmount(
        txDb,
        fxResult.convertedAmount,
        homeCcy,
        'IDR',
        resolvedClaimDate,
        { fallbackService: this.oxrFx },
      );
      const payoutResult = await convertAmount(
        txDb,
        effectiveAmount,
        effectiveCurrency,
        effectivePayoutCurrency,
        resolvedClaimDate,
        { fallbackService: this.oxrFx },
      );

      await txDb
        .update(reimbursementClaims)
        .set({
          originalCurrency: effectiveCurrency,
          originalAmount: String(effectiveAmount),
          convertedCurrency: homeCcy,
          convertedAmount: String(fxResult.convertedAmount),
          exchangeRateId: fxResult.exchangeRateId,
          payoutAmount: String(payoutResult.convertedAmount),
          payoutCurrency: effectivePayoutCurrency,
          workflowAmount: String(Math.round(workflowAmount.convertedAmount)),
          workflowCurrency: 'IDR',
        })
        .where(eq(reimbursementClaims.id, id));

      // Find the workflow instance for this claim
      const [inst] = await txDb
        .select({ id: workflowInstances.id })
        .from(workflowInstances)
        .where(
          and(
            eq(workflowInstances.requestType, 'reimbursement'),
            eq(workflowInstances.subjectId, id),
          ),
        )
        .orderBy(desc(workflowInstances.createdAt))
        .limit(1);
      if (!inst) throw new NotFoundException('no workflow instance found for this claim');

      const result = await this.wf.resubmit({ instanceId: inst.id, byEmployeeId: emp.id }, txDb);

      const [finalClaim] = await txDb
        .select()
        .from(reimbursementClaims)
        .where(eq(reimbursementClaims.id, id))
        .limit(1);
      return { claim: finalClaim, instance: result.instance };
    });
  }

  @Post(':id/mark-paid')
  @HttpCode(200)
  @Roles('finance', 'system_admin')
  async markPaid(@Req() req: AuthedRequest, @Param('id') id: string) {
    const [claim] = await this.db
      .select()
      .from(reimbursementClaims)
      .where(eq(reimbursementClaims.id, id))
      .limit(1);
    if (!claim) throw new NotFoundException();
    if (claim.status !== 'approved') {
      throw new BadRequestException('only approved claims can be marked as paid');
    }

    const [updated] = await this.db
      .update(reimbursementClaims)
      .set({ status: 'paid' })
      .where(eq(reimbursementClaims.id, id))
      .returning();

    await this.db.insert(salaryAccessLog).values({
      actorId: req.user.id,
      employeeId: claim.employeeId,
      fieldName: 'reimbursement_status',
      action: 'mark_paid',
      reasonCode: 'disbursement',
    });

    return { claim: updated };
  }

  @Get('queue/pending')
  @Roles('hr', 'manager', 'director', 'system_admin', 'finance')
  async pending() {
    const rows = await this.db
      .select()
      .from(reimbursementClaims)
      .where(eq(reimbursementClaims.status, 'pending'))
      .orderBy(desc(reimbursementClaims.submittedAt));
    return { claims: rows };
  }

  @Get('queue/awaiting-payment')
  @Roles('finance', 'system_admin')
  async awaitingPayment() {
    const rows = await this.db
      .select({
        id: reimbursementClaims.id,
        employeeId: reimbursementClaims.employeeId,
        category: reimbursementClaims.category,
        amountIdr: reimbursementClaims.amountIdr,
        currency: reimbursementClaims.currency,
        description: reimbursementClaims.description,
        status: reimbursementClaims.status,
        submittedAt: reimbursementClaims.submittedAt,
        payoutAmount: reimbursementClaims.payoutAmount,
        payoutCurrency: reimbursementClaims.payoutCurrency,
        employeeName: employees.fullName,
        employeeCode: employees.employeeCode,
      })
      .from(reimbursementClaims)
      .innerJoin(employees, eq(employees.id, reimbursementClaims.employeeId))
      .where(eq(reimbursementClaims.status, 'approved'))
      .orderBy(desc(reimbursementClaims.submittedAt));
    return { claims: rows };
  }

  @Get(':id')
  async detail(@Req() req: AuthedRequest, @Param('id') id: string) {
    const [row] = await this.db
      .select()
      .from(reimbursementClaims)
      .where(eq(reimbursementClaims.id, id))
      .limit(1);
    if (!row) throw new NotFoundException();

    const callerRoles = [req.user.role, ...(req.user.extraRoles ?? [])];
    const callerEmployeeRows = await this.db
      .select({ id: employees.id })
      .from(employees)
      .where(sql`lower(${employees.email}) = lower(${req.user.email})`)
      .limit(1);
    const callerEmployeeId = callerEmployeeRows[0]?.id ?? null;

    const allowed = await canViewRequestAsApproverOrFinance(this.db, {
      callerEmployeeId,
      callerUserId: req.user.id,
      callerRoles,
      targetEmployeeId: row.employeeId,
      workflowReference: { requestType: 'reimbursement', subjectId: row.id },
    });
    if (!allowed) throw new ForbiddenException();

    const [employee] = await this.db
      .select({
        id: employees.id,
        fullName: employees.fullName,
        email: employees.email,
        employeeCode: employees.employeeCode,
        costCenterId: employees.costCenterId,
        costCenterName: costCenters.name,
      })
      .from(employees)
      .leftJoin(costCenters, eq(costCenters.id, employees.costCenterId))
      .where(eq(employees.id, row.employeeId))
      .limit(1);

    return { claim: row, employee: employee ?? null };
  }

  @Post(':id/cancel')
  @HttpCode(200)
  async cancel(@Req() req: AuthedRequest, @Param('id') id: string, @Body() dto: DecideDto) {
    const [claim] = await this.db
      .select()
      .from(reimbursementClaims)
      .where(eq(reimbursementClaims.id, id))
      .limit(1);
    if (!claim) throw new NotFoundException();
    const emp = await ensureEmployee(this.db, req.user.email);
    await this.wf.cancelBySubject({
      requestType: 'reimbursement',
      subjectId: claim.id,
      submittedByEmployeeId: claim.employeeId,
      byUserId: req.user.id,
      byUserRole: req.user.role,
      byEmployeeId: emp.id,
      comment: dto.comment,
    });
    const [updated] = await this.db
      .select()
      .from(reimbursementClaims)
      .where(eq(reimbursementClaims.id, id))
      .limit(1);
    return { claim: updated };
  }
}
