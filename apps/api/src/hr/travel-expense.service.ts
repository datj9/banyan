/**
 * Travel expense service (HR-23).
 *
 * Manages the lifecycle of travel_expense_lines for a trip's settlement stage.
 * FX conversion reuses convertAmount() / homeCurrency() from fx-converter.ts
 * verbatim — no new math, no re-implementation.
 *
 * Settlement workflow extension:
 *   approved → (employee submits) → pending_settlement
 *              → (approver decides all lines) → settled
 *
 * This is a post-approval, direct status transition — not a new workflow_steps
 * row. The advanceToStage() call in WorkflowService handles the DB write.
 *
 * ISO 27001 A.12.4: every state change writes an audit row via
 * TravelExpenseAuditService. Voids never delete rows.
 */

import { HttpStatus, Injectable, Inject } from '@nestjs/common';
import { and, eq, not, inArray } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { travelExpenseLines, businessTravelRequests, employees } from '@/db/schema';
import { convertAmount, homeCurrency } from '@/hr/fx-converter';
import { StructuredHttpException } from '@/common/errors/structured-http.exception';
import { REIMB_ERROR_CODES, TRAVEL_ERROR_CODES } from '@/common/errors/reimbursement-error-codes';
import { TravelExpenseAuditService } from '@/hr/travel-expense-audit.service';
import { WorkflowService } from '@/workflow/workflow.service';
import type { AddExpenseLineDto, EditExpenseLineDto, ExpenseLineDecisionDto } from '@/hr/dto';

type TravelExpenseLine = typeof travelExpenseLines.$inferSelect;
type BusinessTravelRequest = typeof businessTravelRequests.$inferSelect;
type Employee = typeof employees.$inferSelect;

@Injectable()
export class TravelExpenseService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly audit: TravelExpenseAuditService,
    private readonly wf: WorkflowService,
  ) {}

  async addExpenseLine(
    trip: BusinessTravelRequest,
    employee: Employee,
    dto: AddExpenseLineDto,
    actorRole: string,
    actorUserId?: string | null,
    ip?: string,
  ): Promise<TravelExpenseLine> {
    guardTripApproved(trip);
    guardTripEnded(trip);

    const homeCcy = homeCurrency(employee.countryCode);
    if (!homeCcy) {
      throw new StructuredHttpException({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        error: 'Unprocessable Entity',
        message: `Cannot resolve home currency for country ${employee.countryCode}.`,
        code: REIMB_ERROR_CODES.HOME_CURRENCY_UNRESOLVED,
        params: { countryCode: employee.countryCode },
      });
    }

    const fxResult = await convertAmount(
      this.db,
      dto.originalAmount,
      dto.originalCurrency,
      homeCcy,
      dto.expenseDate,
    );

    const [line] = await this.db
      .insert(travelExpenseLines)
      .values({
        tripId: trip.id,
        employeeId: employee.id,
        originalAmount: String(dto.originalAmount),
        originalCurrency: dto.originalCurrency,
        convertedAmount: String(fxResult.convertedAmount),
        convertedCurrency: homeCcy,
        exchangeRateId: fxResult.exchangeRateId,
        expenseDate: dto.expenseDate,
        vendor: dto.vendor ?? null,
        description: dto.description ?? null,
        receiptFileId: dto.receiptFileId ?? null,
        lineStatus: 'draft',
        rawOcrText: dto.rawOcrText ?? null,
        ocrConfidence: dto.ocrConfidence != null ? String(dto.ocrConfidence) : null,
        ocrSource: dto.ocrSource ?? null,
      })
      .returning();

    await this.audit.write({
      actorId: employee.id,
      actorUserId: actorUserId ?? null,
      actorRole,
      employeeId: employee.id,
      tripId: trip.id,
      expenseLineId: line!.id,
      action: 'created',
      fromStatus: null,
      toStatus: 'draft',
      after: lineToAuditSnapshot(line!),
      ip,
    });

    return line!;
  }

  async editExpenseLine(
    trip: BusinessTravelRequest,
    line: TravelExpenseLine,
    employee: Employee,
    dto: EditExpenseLineDto,
    actorRole: string,
    actorUserId?: string | null,
    ip?: string,
  ): Promise<TravelExpenseLine> {
    guardLineOwned(line, employee.id);
    if (line.lineStatus !== 'draft') {
      throw new StructuredHttpException({
        status: HttpStatus.CONFLICT,
        error: 'Conflict',
        message: 'Only draft expense lines can be edited.',
        code: TRAVEL_ERROR_CODES.LINE_NOT_DRAFT,
        params: { lineId: line.id, lineStatus: line.lineStatus },
      });
    }

    const homeCcy = homeCurrency(employee.countryCode);
    if (!homeCcy) {
      throw new StructuredHttpException({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        error: 'Unprocessable Entity',
        message: `Cannot resolve home currency for country ${employee.countryCode}.`,
        code: REIMB_ERROR_CODES.HOME_CURRENCY_UNRESOLVED,
        params: { countryCode: employee.countryCode },
      });
    }

    const effectiveAmount = dto.originalAmount ?? Number(line.originalAmount);
    const effectiveCurrency = dto.originalCurrency ?? line.originalCurrency;
    const effectiveDate = dto.expenseDate ?? line.expenseDate;

    const fxResult = await convertAmount(
      this.db,
      effectiveAmount,
      effectiveCurrency,
      homeCcy,
      effectiveDate,
    );

    const beforeSnapshot = lineToAuditSnapshot(line);
    const [updated] = await this.db
      .update(travelExpenseLines)
      .set({
        originalAmount: String(effectiveAmount),
        originalCurrency: effectiveCurrency,
        convertedAmount: String(fxResult.convertedAmount),
        convertedCurrency: homeCcy,
        exchangeRateId: fxResult.exchangeRateId,
        expenseDate: effectiveDate,
        vendor: dto.vendor ?? line.vendor,
        description: dto.description ?? line.description,
        receiptFileId: dto.receiptFileId ?? line.receiptFileId,
        updatedAt: new Date(),
      })
      .where(eq(travelExpenseLines.id, line.id))
      .returning();

    await this.audit.write({
      actorId: employee.id,
      actorUserId: actorUserId ?? null,
      actorRole,
      employeeId: employee.id,
      tripId: trip.id,
      expenseLineId: line.id,
      action: 'edited',
      fromStatus: 'draft',
      toStatus: 'draft',
      before: beforeSnapshot,
      after: lineToAuditSnapshot(updated!),
      ip,
    });

    return updated!;
  }

  async submitTripSettlement(
    trip: BusinessTravelRequest,
    employee: Employee,
    actorRole: string,
    actorUserId?: string | null,
    ip?: string,
  ): Promise<void> {
    guardTripApproved(trip);
    guardTripEnded(trip);

    const draftLines = await this.db
      .select()
      .from(travelExpenseLines)
      .where(
        and(eq(travelExpenseLines.tripId, trip.id), eq(travelExpenseLines.lineStatus, 'draft')),
      );

    if (draftLines.length === 0) {
      throw new StructuredHttpException({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        error: 'Unprocessable Entity',
        message: 'Cannot submit settlement with no draft expense lines.',
        code: TRAVEL_ERROR_CODES.SETTLEMENT_EMPTY,
        params: { tripId: trip.id },
      });
    }

    const lineIds = draftLines.map((l) => l.id);
    await this.db
      .update(travelExpenseLines)
      .set({ lineStatus: 'pending', updatedAt: new Date() })
      .where(inArray(travelExpenseLines.id, lineIds));

    for (const line of draftLines) {
      await this.audit.write({
        actorId: employee.id,
        actorUserId: actorUserId ?? null,
        actorRole,
        employeeId: employee.id,
        tripId: trip.id,
        expenseLineId: line.id,
        action: 'submitted',
        fromStatus: 'draft',
        toStatus: 'pending',
        ip,
      });
    }

    await this.wf.advanceToStage({
      requestType: 'travel',
      subjectId: trip.id,
      stage: 'pending_settlement',
    });
  }

  async decideExpenseLines(
    trip: BusinessTravelRequest,
    decisions: ExpenseLineDecisionDto[],
    approver: Employee,
    actorRole: string,
    actorUserId?: string | null,
    ip?: string,
  ): Promise<void> {
    for (const decision of decisions) {
      const [line] = await this.db
        .select()
        .from(travelExpenseLines)
        .where(
          and(eq(travelExpenseLines.id, decision.lineId), eq(travelExpenseLines.tripId, trip.id)),
        )
        .limit(1);

      if (!line) continue;
      // Only act on lines that are in `pending` state. Ignoring already-decided
      // lines prevents double-approval and misleading audit rows.
      if (line.lineStatus !== 'pending') continue;

      const beforeSnapshot = lineToAuditSnapshot(line);

      if (decision.action === 'approve') {
        await this.db
          .update(travelExpenseLines)
          .set({ lineStatus: 'approved', updatedAt: new Date() })
          .where(eq(travelExpenseLines.id, line.id));
        await this.audit.write({
          actorId: approver.id,
          actorUserId: actorUserId ?? null,
          actorRole,
          employeeId: line.employeeId,
          tripId: trip.id,
          expenseLineId: line.id,
          action: 'approved',
          fromStatus: line.lineStatus,
          toStatus: 'approved',
          before: beforeSnapshot,
          comment: decision.comment,
          ip,
        });
      } else if (decision.action === 'change_request') {
        await this.db
          .update(travelExpenseLines)
          .set({ lineStatus: 'draft', updatedAt: new Date() })
          .where(eq(travelExpenseLines.id, line.id));
        await this.audit.write({
          actorId: approver.id,
          actorUserId: actorUserId ?? null,
          actorRole,
          employeeId: line.employeeId,
          tripId: trip.id,
          expenseLineId: line.id,
          action: 'change_requested',
          fromStatus: line.lineStatus,
          toStatus: 'draft',
          before: beforeSnapshot,
          comment: decision.comment,
          ip,
        });
        // Flip parent trip back to approved so employee can re-edit
        await this.db
          .update(businessTravelRequests)
          .set({ status: 'approved' })
          .where(eq(businessTravelRequests.id, trip.id));
      } else if (decision.action === 'void') {
        await this.db
          .update(travelExpenseLines)
          .set({ lineStatus: 'voided', updatedAt: new Date() })
          .where(eq(travelExpenseLines.id, line.id));
        await this.audit.write({
          actorId: approver.id,
          actorUserId: actorUserId ?? null,
          actorRole,
          employeeId: line.employeeId,
          tripId: trip.id,
          expenseLineId: line.id,
          action: 'voided',
          fromStatus: line.lineStatus,
          toStatus: 'voided',
          before: beforeSnapshot,
          comment: decision.comment,
          ip,
        });
      }
    }

    // After all decisions, check if any `pending` lines remain.
    // If none remain, advance trip to `settled`.
    const remainingPending = await this.db
      .select({ id: travelExpenseLines.id })
      .from(travelExpenseLines)
      .where(
        and(eq(travelExpenseLines.tripId, trip.id), eq(travelExpenseLines.lineStatus, 'pending')),
      )
      .limit(1);

    if (remainingPending.length === 0) {
      await this.wf.advanceToStage({ requestType: 'travel', subjectId: trip.id, stage: 'settled' });
    }
  }

  async voidLinesOnTripCancel(
    trip: BusinessTravelRequest,
    actor: Employee,
    actorRole: string,
    actorUserId?: string | null,
    ip?: string,
  ): Promise<void> {
    const activeLines = await this.db
      .select()
      .from(travelExpenseLines)
      .where(
        and(
          eq(travelExpenseLines.tripId, trip.id),
          not(eq(travelExpenseLines.lineStatus, 'voided')),
        ),
      );

    if (activeLines.length === 0) return;

    const activeLineIds = activeLines.map((l) => l.id);
    await this.db
      .update(travelExpenseLines)
      .set({ lineStatus: 'voided', updatedAt: new Date() })
      .where(inArray(travelExpenseLines.id, activeLineIds));

    for (const line of activeLines) {
      await this.audit.write({
        actorId: actor.id,
        actorUserId: actorUserId ?? null,
        actorRole,
        employeeId: line.employeeId,
        tripId: trip.id,
        expenseLineId: line.id,
        action: 'trip_canceled',
        fromStatus: line.lineStatus,
        toStatus: 'voided',
        before: lineToAuditSnapshot(line),
        ip,
      });
    }
  }

  async listLines(tripId: string): Promise<TravelExpenseLine[]> {
    return this.db.select().from(travelExpenseLines).where(eq(travelExpenseLines.tripId, tripId));
  }

  async getLine(lineId: string, tripId: string): Promise<TravelExpenseLine | null> {
    const [line] = await this.db
      .select()
      .from(travelExpenseLines)
      .where(and(eq(travelExpenseLines.id, lineId), eq(travelExpenseLines.tripId, tripId)))
      .limit(1);
    return line ?? null;
  }

  async deleteDraftLine(
    line: TravelExpenseLine,
    employee: Employee,
    _actorRole: string,
    _actorUserId?: string | null,
    _ip?: string,
  ): Promise<void> {
    guardLineOwned(line, employee.id);
    if (line.lineStatus !== 'draft') {
      throw new StructuredHttpException({
        status: HttpStatus.CONFLICT,
        error: 'Conflict',
        message: 'Only draft expense lines can be deleted.',
        code: TRAVEL_ERROR_CODES.LINE_NOT_DRAFT,
        params: { lineId: line.id, lineStatus: line.lineStatus },
      });
    }

    await this.db.delete(travelExpenseLines).where(eq(travelExpenseLines.id, line.id));
  }
}

// ─── Guards (pure — no DB) ────────────────────────────────────────────────────

function guardTripApproved(trip: BusinessTravelRequest): void {
  if (trip.status !== 'approved') {
    throw new StructuredHttpException({
      status: HttpStatus.UNPROCESSABLE_ENTITY,
      error: 'Unprocessable Entity',
      message: 'Expense lines can only be added to approved trips.',
      code: TRAVEL_ERROR_CODES.TRIP_NOT_APPROVED,
      params: { tripId: trip.id, tripStatus: trip.status },
    });
  }
}

function guardTripEnded(trip: BusinessTravelRequest): void {
  const now = new Date();
  const endDate = new Date(trip.endDate);
  if (endDate >= now) {
    throw new StructuredHttpException({
      status: HttpStatus.UNPROCESSABLE_ENTITY,
      error: 'Unprocessable Entity',
      message: 'Expense lines can only be added after the trip has ended.',
      code: TRAVEL_ERROR_CODES.TRIP_NOT_ENDED,
      params: { tripId: trip.id, endDate: trip.endDate.toISOString().slice(0, 10) },
    });
  }
}

function guardLineOwned(line: TravelExpenseLine, employeeId: string): void {
  if (line.employeeId !== employeeId) {
    throw new StructuredHttpException({
      status: HttpStatus.FORBIDDEN,
      error: 'Forbidden',
      message: 'You are not the owner of this expense line.',
      code: TRAVEL_ERROR_CODES.LINE_NOT_OWNED,
      params: { lineId: line.id },
    });
  }
}

function lineToAuditSnapshot(line: TravelExpenseLine): Record<string, unknown> {
  return {
    id: line.id,
    originalAmount: line.originalAmount,
    originalCurrency: line.originalCurrency,
    convertedAmount: line.convertedAmount,
    convertedCurrency: line.convertedCurrency,
    expenseDate: line.expenseDate,
    lineStatus: line.lineStatus,
    vendor: line.vendor,
  };
}
