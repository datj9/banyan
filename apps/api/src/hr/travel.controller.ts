import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Req,
  UseGuards,
  HttpCode,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  Inject,
  Logger,
} from '@nestjs/common';
import type { Request } from 'express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle, seconds } from '@nestjs/throttler';
import { eq, desc, and, sql, asc } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import {
  businessTravelRequests,
  employees,
  travelBreakdownItems,
  costCenters,
  salaryAccessLog,
} from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import {
  CreateTravelDto,
  DecideDto,
  AddExpenseLineDto,
  EditExpenseLineDto,
  DecideExpenseLinesDto,
  EditTravelDto,
  ReRequestTravelDto,
  PreviewPayoutDto,
} from '@/hr/dto';
import { ensureEmployee } from '@/hr/employee-context';
import { WorkflowService } from '@/workflow/workflow.service';
import { Roles } from '@/hr/roles.decorator';
import { TravelExpenseService } from '@/hr/travel-expense.service';
import { OpenExchangeRatesFxService } from '@/hr/openexchangerates-fx.service';
import { homeCurrency } from '@/hr/fx-converter';
import {
  convertTravelAmount,
  sumBreakdownInTripCurrency,
  todayIsoDate,
} from '@/hr/travel-fx-helpers';
import { AuthedRequest, hasEffectiveRole, hasAnyApproverRole } from '@/common/effective-roles';
import { canViewRequestAsApproverOrFinance } from '@/common/approver-scope';

@ApiTags('travel')
@ApiBearerAuth()
@Controller('travel')
@UseGuards(JwtAuthGuard, RolesGuard)
export class TravelController {
  private readonly logger = new Logger(TravelController.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly wf: WorkflowService,
    private readonly expenseSvc: TravelExpenseService,
    private readonly oxrFx: OpenExchangeRatesFxService,
  ) {}

  /**
   * POST /travel/fx/preview-payout — authenticated users only.
   *
   * Business travel uses today's FX date because trips can be booked for future dates.
   * FX_RATE_MISSING bubbles up as 422 if neither DB nor OXR has a rate.
   */
  @Post('fx/preview-payout')
  @Throttle({ medium: { limit: 6, ttl: seconds(10) } })
  @HttpCode(200)
  async previewPayout(@Body() dto: PreviewPayoutDto) {
    const asOfDate = todayIsoDate();
    const result = await convertTravelAmount({
      db: this.db,
      amount: dto.originalAmount,
      fromCurrency: dto.originalCurrency,
      toCurrency: dto.payoutCurrency,
      asOfDate,
      fallbackService: this.oxrFx,
    });
    return {
      payoutAmount: result.convertedAmount,
      payoutCurrency: dto.payoutCurrency,
      asOfDate,
      exchangeRateId: result.exchangeRateId,
    };
  }

  @Get()
  async listMine(@Req() req: AuthedRequest) {
    const emp = await ensureEmployee(this.db, req.user.email);
    const rows = await this.db
      .select()
      .from(businessTravelRequests)
      .where(eq(businessTravelRequests.employeeId, emp.id))
      .orderBy(desc(businessTravelRequests.submittedAt));
    return { trips: rows };
  }

  @Get(':id')
  async detail(@Req() req: AuthedRequest, @Param('id') id: string) {
    const [row] = await this.db
      .select()
      .from(businessTravelRequests)
      .where(eq(businessTravelRequests.id, id))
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
      workflowReference: { requestType: 'travel', subjectId: row.id },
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

    const expenseLines = await this.expenseSvc.listLines(id);
    const breakdownItems = await this.db
      .select()
      .from(travelBreakdownItems)
      .where(eq(travelBreakdownItems.tripId, id))
      .orderBy(asc(travelBreakdownItems.position));

    return { trip: row, employee: employee ?? null, expenseLines, breakdownItems };
  }

  @Post()
  async create(@Req() req: AuthedRequest, @Body() dto: CreateTravelDto) {
    const emp = await ensureEmployee(this.db, req.user.email);
    const tripCurrency = dto.currency ?? 'IDR';
    const payoutCurrency = dto.payoutCurrency ?? emp.salaryCurrency ?? tripCurrency;
    const homeCcy = homeCurrency(emp.countryCode);
    const asOfDate = todayIsoDate();

    // Derive the trip's originalAmount in tripCurrency — never from km.
    // Source order:
    //   1. explicitOriginalAmount (FE-supplied)
    //   2. sumBreakdownInTripCurrency (converts all items to tripCurrency before summing)
    //   3. 0 (degenerate)
    let originalAmount: number;
    if (dto.originalAmount && dto.originalAmount > 0) {
      originalAmount = dto.originalAmount;
    } else if (dto.breakdownItems && dto.breakdownItems.length > 0) {
      originalAmount = await sumBreakdownInTripCurrency({
        db: this.db,
        breakdownItems: dto.breakdownItems,
        tripCurrency,
        asOfDate,
        fallbackService: this.oxrFx,
      });
    } else {
      originalAmount = 0;
    }

    const convertedResult = homeCcy
      ? await convertTravelAmount({
          db: this.db,
          amount: originalAmount,
          fromCurrency: tripCurrency,
          toCurrency: homeCcy,
          asOfDate,
          fallbackService: this.oxrFx,
        })
      : null;
    const payoutResult = await convertTravelAmount({
      db: this.db,
      amount: originalAmount,
      fromCurrency: tripCurrency,
      toCurrency: payoutCurrency,
      asOfDate,
      fallbackService: this.oxrFx,
    });

    const [row] = await this.db
      .insert(businessTravelRequests)
      .values({
        employeeId: emp.id,
        destination: dto.destination,
        isInternational: dto.isInternational ?? false,
        startDate: new Date(dto.startDate),
        endDate: new Date(dto.endDate),
        kmEstimate: dto.kmEstimate,
        currency: tripCurrency,
        originalAmount: String(originalAmount),
        originalCurrency: tripCurrency,
        convertedAmount: convertedResult ? String(convertedResult.convertedAmount) : null,
        convertedCurrency: homeCcy,
        exchangeRateId: convertedResult?.exchangeRateId ?? null,
        payoutAmount: String(payoutResult.convertedAmount),
        payoutCurrency,
        status: 'pending',
      })
      .returning();

    if (row?.id && dto.breakdownItems && dto.breakdownItems.length > 0) {
      await this.db.insert(travelBreakdownItems).values(
        dto.breakdownItems.map((item, index) => ({
          tripId: row.id,
          category: item.category,
          description: item.description ?? null,
          itemDate: item.itemDate ? item.itemDate : null,
          amount: String(item.amount),
          currency: item.currency,
          position: index,
        })),
      );
    }

    const instance = await this.wf.startInstance({
      requestType: 'travel',
      subjectId: row!.id,
      submittedByEmployeeId: emp.id,
      context: {
        destination: dto.destination,
        isInternational: dto.isInternational ?? false,
        km: dto.kmEstimate ?? 0,
      },
    });
    return { trip: row, workflowInstanceId: instance.instanceId };
  }

  @Post(':id/cancel')
  @HttpCode(200)
  async cancel(@Req() req: AuthedRequest, @Param('id') id: string, @Body() dto: DecideDto) {
    const [trip] = await this.db
      .select()
      .from(businessTravelRequests)
      .where(eq(businessTravelRequests.id, id))
      .limit(1);
    if (!trip) throw new NotFoundException();
    const emp = await ensureEmployee(this.db, req.user.email);

    // Void any non-voided expense lines before cancelling the trip (A.12.4).
    await this.expenseSvc.voidLinesOnTripCancel(trip, emp, req.user.role, req.user.id, getIp(req));

    await this.wf.cancelBySubject({
      requestType: 'travel',
      subjectId: trip.id,
      submittedByEmployeeId: trip.employeeId,
      byUserId: req.user.id,
      byUserRole: req.user.role,
      byEmployeeId: emp.id,
      comment: dto.comment,
    });
    const [updated] = await this.db
      .select()
      .from(businessTravelRequests)
      .where(eq(businessTravelRequests.id, id))
      .limit(1);
    return { trip: updated };
  }

  @Patch(':id')
  async edit(@Req() req: AuthedRequest, @Param('id') id: string, @Body() dto: EditTravelDto) {
    const trip = await this.requireTrip(id);
    if (trip.status !== 'rejected') {
      throw new BadRequestException('only rejected trips can be edited');
    }
    await this.requireOwner(req, trip); // authz check: must be trip owner

    const setFields: Partial<typeof businessTravelRequests.$inferInsert> = {};
    if (dto.destination !== undefined) setFields.destination = dto.destination;
    if (dto.isInternational !== undefined) setFields.isInternational = dto.isInternational;
    if (dto.startDate !== undefined) setFields.startDate = new Date(dto.startDate);
    if (dto.endDate !== undefined) setFields.endDate = new Date(dto.endDate);
    if (dto.kmEstimate !== undefined) setFields.kmEstimate = dto.kmEstimate;
    if (dto.currency !== undefined) setFields.currency = dto.currency;

    const [updated] = await this.db
      .update(businessTravelRequests)
      .set(setFields)
      .where(eq(businessTravelRequests.id, id))
      .returning();

    // Sync breakdown items: replace all existing items with the new payload if provided.
    // Omitting breakdownItems from the request body preserves existing rows (edit patch semantics).
    if (dto.breakdownItems !== undefined) {
      await this.db.delete(travelBreakdownItems).where(eq(travelBreakdownItems.tripId, id));
      if (dto.breakdownItems.length > 0) {
        await this.db.insert(travelBreakdownItems).values(
          dto.breakdownItems.map((item, index) => ({
            tripId: id,
            category: item.category,
            description: item.description ?? null,
            itemDate: item.itemDate ?? null,
            amount: String(item.amount),
            currency: item.currency,
            position: index,
          })),
        );
      }
    }

    return { trip: updated };
  }

  /** POST /travel/:id/re-request — owner only, rejected trips only */
  @Post(':id/re-request')
  @HttpCode(200)
  async reRequest(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() _dto: ReRequestTravelDto,
  ) {
    const trip = await this.requireTrip(id);
    if (trip.status !== 'rejected') {
      throw new BadRequestException('only rejected trips can be re-requested');
    }
    const emp = await this.requireOwner(req, trip);

    // Re-open the workflow instance so it goes back to pending approver review.
    await this.wf.resubmitTravel({
      tripId: trip.id,
      submittedByEmployeeId: emp.id,
    });

    const [updated] = await this.db
      .select()
      .from(businessTravelRequests)
      .where(eq(businessTravelRequests.id, id))
      .limit(1);
    return { trip: updated };
  }

  @Post(':id/mark-paid')
  @HttpCode(200)
  @Roles('finance', 'system_admin')
  async markPaid(@Req() req: AuthedRequest, @Param('id') id: string) {
    const trip = await this.requireTrip(id);
    if (trip.status !== 'pending_settlement') {
      throw new BadRequestException('only trips pending settlement can be marked as paid');
    }

    await this.wf.advanceToStage({ requestType: 'travel', subjectId: trip.id, stage: 'settled' });

    await this.db.insert(salaryAccessLog).values({
      actorId: req.user.id,
      employeeId: trip.employeeId,
      fieldName: 'travel_status',
      action: 'mark_paid',
      reasonCode: 'disbursement',
    });

    const [updated] = await this.db
      .select()
      .from(businessTravelRequests)
      .where(eq(businessTravelRequests.id, id))
      .limit(1);
    return { trip: updated };
  }

  @Get('queue/awaiting-payment')
  @Roles('finance', 'system_admin')
  async awaitingPayment() {
    const rows = await this.db
      .select({
        id: businessTravelRequests.id,
        employeeId: businessTravelRequests.employeeId,
        destination: businessTravelRequests.destination,
        isInternational: businessTravelRequests.isInternational,
        startDate: businessTravelRequests.startDate,
        endDate: businessTravelRequests.endDate,
        kmEstimate: businessTravelRequests.kmEstimate,
        currency: businessTravelRequests.currency,
        payoutAmount: businessTravelRequests.payoutAmount,
        payoutCurrency: businessTravelRequests.payoutCurrency,
        status: businessTravelRequests.status,
        submittedAt: businessTravelRequests.submittedAt,
        employeeName: employees.fullName,
        employeeCode: employees.employeeCode,
      })
      .from(businessTravelRequests)
      .innerJoin(employees, eq(employees.id, businessTravelRequests.employeeId))
      .where(eq(businessTravelRequests.status, 'pending_settlement'))
      .orderBy(desc(businessTravelRequests.submittedAt));
    return { trips: rows };
  }

  // ─── Expense line endpoints ─────────────────────────────────────────────────

  /** GET /travel/:id/expense-lines — owner, APPROVER_ROLES, or finance */
  @Get(':id/expense-lines')
  async listExpenseLines(@Req() req: AuthedRequest, @Param('id') id: string) {
    const trip = await this.requireTrip(id);
    await this.requireOwnerOrApprover(req, trip);
    const lines = await this.expenseSvc.listLines(id);
    return { lines };
  }

  /** POST /travel/:id/expense-lines — owner only */
  @Post(':id/expense-lines')
  @HttpCode(201)
  async addExpenseLine(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() dto: AddExpenseLineDto,
  ) {
    const trip = await this.requireTrip(id);
    const emp = await this.requireOwner(req, trip);
    const line = await this.expenseSvc.addExpenseLine(
      trip,
      emp,
      dto,
      req.user.role,
      req.user.id,
      getIp(req),
    );
    return { line };
  }

  /** PATCH /travel/:id/expense-lines/:lineId — owner only, draft only */
  @Patch(':id/expense-lines/:lineId')
  async editExpenseLine(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Param('lineId') lineId: string,
    @Body() dto: EditExpenseLineDto,
  ) {
    const trip = await this.requireTrip(id);
    const emp = await this.requireOwner(req, trip);
    const line = await this.expenseSvc.getLine(lineId, id);
    if (!line) throw new NotFoundException('expense line not found');
    const updated = await this.expenseSvc.editExpenseLine(
      trip,
      line,
      emp,
      dto,
      req.user.role,
      req.user.id,
      getIp(req),
    );
    return { line: updated };
  }

  /** DELETE /travel/:id/expense-lines/:lineId — owner only, draft only */
  @Delete(':id/expense-lines/:lineId')
  @HttpCode(200)
  async deleteExpenseLine(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Param('lineId') lineId: string,
  ) {
    const trip = await this.requireTrip(id);
    const emp = await this.requireOwner(req, trip);
    const line = await this.expenseSvc.getLine(lineId, id);
    if (!line) throw new NotFoundException('expense line not found');
    await this.expenseSvc.deleteDraftLine(line, emp, req.user.role, req.user.id, getIp(req));
    return { ok: true };
  }

  /** POST /travel/:id/expense-lines/submit — owner only */
  @Post(':id/expense-lines/submit')
  @HttpCode(200)
  async submitForSettlement(@Req() req: AuthedRequest, @Param('id') id: string) {
    const trip = await this.requireTrip(id);
    const emp = await this.requireOwner(req, trip);
    await this.expenseSvc.submitTripSettlement(trip, emp, req.user.role, req.user.id, getIp(req));
    const [updated] = await this.db
      .select()
      .from(businessTravelRequests)
      .where(eq(businessTravelRequests.id, id))
      .limit(1);
    return { trip: updated };
  }

  /** POST /travel/:id/expense-lines/decide — APPROVER_ROLES or finance */
  @Post(':id/expense-lines/decide')
  @HttpCode(200)
  async decideExpenseLines(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() dto: DecideExpenseLinesDto,
  ) {
    if (!hasAnyApproverRole(req) && !hasEffectiveRole(req, 'finance')) {
      throw new ForbiddenException();
    }
    const trip = await this.requireTrip(id);
    const approver = await ensureEmployee(this.db, req.user.email);
    await this.expenseSvc.decideExpenseLines(
      trip,
      dto.decisions,
      approver,
      req.user.role,
      req.user.id,
      getIp(req),
    );
    const [updated] = await this.db
      .select()
      .from(businessTravelRequests)
      .where(eq(businessTravelRequests.id, id))
      .limit(1);
    const lines = await this.expenseSvc.listLines(id);
    return { trip: updated, lines };
  }

  // ─── Private helpers ────────────────────────────────────────────────────────

  private async requireTrip(id: string) {
    const [trip] = await this.db
      .select()
      .from(businessTravelRequests)
      .where(eq(businessTravelRequests.id, id))
      .limit(1);
    if (!trip) throw new NotFoundException('trip not found');
    return trip;
  }

  private async requireOwner(req: AuthedRequest, trip: typeof businessTravelRequests.$inferSelect) {
    const emp = await ensureEmployee(this.db, req.user.email);
    const isOwner = await this.db
      .select({ id: employees.id })
      .from(employees)
      .where(
        and(
          eq(employees.id, trip.employeeId),
          sql`lower(${employees.email}) = lower(${req.user.email})`,
        ),
      )
      .limit(1);
    if (isOwner.length === 0) throw new ForbiddenException();
    return emp;
  }

  private async requireOwnerOrApprover(
    req: AuthedRequest,
    trip: typeof businessTravelRequests.$inferSelect,
  ): Promise<void> {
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
      targetEmployeeId: trip.employeeId,
      workflowReference: { requestType: 'travel', subjectId: trip.id },
    });
    if (!allowed) throw new ForbiddenException();
  }
}

function getIp(req: Request): string | undefined {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string') return forwarded.split(',')[0]?.trim();
  return req.socket?.remoteAddress;
}
