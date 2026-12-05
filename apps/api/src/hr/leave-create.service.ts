import { BadRequestException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, eq, gte, isNull, lte, or } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { employeeLeaveOverrides, leaveBalances, leaveRequests } from '@/db/schema';
import { ensureEmployee } from '@/hr/employee-context';
import { CreateLeaveDto } from '@/hr/dto';
import { WorkflowService } from '@/workflow/workflow.service';
import { LeaveAuditService } from '@/hr/leave-audit.service';
import { HolidaysService } from '@/hr/holidays/holidays.service';
import { StructuredHttpException } from '@/common/errors/structured-http.exception';
import { LEAVE_ERROR_CODES } from '@/common/errors/leave-error-codes';
import {
  hasAnyWorkingDay,
  isWeekend,
  requestedDays,
  type DayPortion,
} from '@/hr/leave-accrual';
import { computeAvailableDays } from '@/hr/leave.controller';
import type { AuthedRequest } from '@/common/effective-roles';

@Injectable()
export class LeaveCreateService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly wf: WorkflowService,
    private readonly audit: LeaveAuditService,
    private readonly holidaysSvc: HolidaysService,
  ) {}

  async create(req: AuthedRequest, dto: CreateLeaveDto) {
    const emp = await ensureEmployee(this.db, req.user.email);
    const start = new Date(dto.startDate);
    const end = new Date(dto.endDate);
    if (end < start) {
      throw new StructuredHttpException({
        status: HttpStatus.BAD_REQUEST,
        error: 'Bad Request',
        message: 'endDate must be on or after startDate',
        code: LEAVE_ERROR_CODES.DATE_RANGE_INVALID,
        field: 'endDate',
      });
    }

    const isSingleDay = start.getTime() === end.getTime();
    const startDayPortion: DayPortion = dto.startDayPortion ?? dto.dayPortion ?? 'full';
    const endDayPortion: DayPortion = isSingleDay ? 'full' : (dto.endDayPortion ?? 'full');
    validateDayPortionSpan(start, end, startDayPortion, endDayPortion, isSingleDay);

    const holidays = await this.holidaysSvc.holidaySetForSpan(emp.countryCode, start, end);
    const days = requestedDays(start, end, startDayPortion, endDayPortion, holidays);

    if (!hasAnyWorkingDay(start, end, holidays)) {
      throw new StructuredHttpException({
        status: HttpStatus.BAD_REQUEST,
        error: 'Bad Request',
        message: 'Leave request must include at least one working day',
        code: LEAVE_ERROR_CODES.HOLIDAY_ONLY_INVALID,
        field: 'startDate',
      });
    }

    if (dto.leaveType === 'annual' && emp.probationEndDate && emp.probationEndDate > new Date()) {
      throw new StructuredHttpException({
        status: HttpStatus.BAD_REQUEST,
        error: 'Bad Request',
        message: 'Annual leave not available during probation period',
        code: LEAVE_ERROR_CODES.ANNUAL_BLOCKED_DURING_PROBATION,
        field: 'leaveType',
        params: { probationEndDate: emp.probationEndDate.toISOString().slice(0, 10) },
      });
    }

    await this.assertSufficientBalance(emp.id, dto.leaveType, days);

    const overlapping = await this.db
      .select({ id: leaveRequests.id })
      .from(leaveRequests)
      .where(
        and(
          eq(leaveRequests.employeeId, emp.id),
          or(eq(leaveRequests.status, 'pending'), eq(leaveRequests.status, 'approved')),
          lte(leaveRequests.startDate, end),
          gte(leaveRequests.endDate, start),
        ),
      )
      .limit(1);

    if (overlapping.length > 0) {
      throw new StructuredHttpException({
        status: HttpStatus.CONFLICT,
        error: 'Conflict',
        message: 'Leave request overlaps with an existing pending or approved request',
        code: LEAVE_ERROR_CODES.OVERLAPPING_REQUEST,
        field: 'startDate',
        params: { conflictingLeaveRequestId: overlapping[0]!.id },
      });
    }

    const [row] = await this.db
      .insert(leaveRequests)
      .values({
        employeeId: emp.id,
        leaveType: dto.leaveType,
        startDate: start,
        endDate: end,
        dayPortion: startDayPortion,
        startDayPortion,
        endDayPortion,
        status: 'pending',
      })
      .returning();

    const instance = await this.wf.startInstance({
      requestType: 'leave',
      subjectId: row!.id,
      submittedByEmployeeId: emp.id,
      context: {
        leaveType: dto.leaveType,
        days,
        halfDay: startDayPortion !== 'full' || endDayPortion !== 'full',
        dayPortion: startDayPortion,
        startDayPortion,
        endDayPortion,
      },
    });

    await this.audit.record({
      actorId: req.user.id,
      actorRole: req.user.role,
      employeeId: emp.id,
      leaveRequestId: row!.id,
      action: 'created',
      fromStatus: null,
      toStatus: 'pending',
      leaveType: dto.leaveType,
      days,
      ip: req.ip ?? null,
    });

    return { request: row, workflowInstanceId: instance.instanceId };
  }

  private async assertSufficientBalance(
    employeeId: string,
    leaveType: string,
    days: number,
  ): Promise<void> {
    const year = new Date().getUTCFullYear();
    const [balanceRow, overrideRow] = await Promise.all([
      this.db
        .select()
        .from(leaveBalances)
        .where(
          and(
            eq(leaveBalances.employeeId, employeeId),
            eq(leaveBalances.year, year),
            eq(leaveBalances.leaveType, leaveType),
            isNull(leaveBalances.removedFromPolicyAt),
          ),
        )
        .limit(1)
        .then((rows) => rows[0]),
      this.db
        .select()
        .from(employeeLeaveOverrides)
        .where(
          and(
            eq(employeeLeaveOverrides.employeeId, employeeId),
            eq(employeeLeaveOverrides.year, year),
            eq(employeeLeaveOverrides.leaveType, leaveType),
          ),
        )
        .limit(1)
        .then((rows) => rows[0]),
    ]);

    const available = computeAvailableDays(balanceRow, overrideRow);
    if (days > available + 1e-9) {
      throw new StructuredHttpException({
        status: HttpStatus.BAD_REQUEST,
        error: 'Bad Request',
        message: `Insufficient ${leaveType} balance: requested ${days} day(s), available ${available}`,
        code: LEAVE_ERROR_CODES.INSUFFICIENT_BALANCE,
        field: 'leaveType',
        params: { leaveType, requested: days, available },
      });
    }
  }
}

function validateDayPortionSpan(
  startDate: Date,
  endDate: Date,
  startDayPortion: DayPortion,
  endDayPortion: DayPortion,
  isSingleDay: boolean,
): void {
  if (startDayPortion !== 'full' && isWeekend(startDate)) {
    throw new StructuredHttpException({
      status: HttpStatus.BAD_REQUEST,
      error: 'Bad Request',
      message: 'Start day portion cannot be half-day on a weekend',
      code: LEAVE_ERROR_CODES.HALF_DAY_SPAN_INVALID,
      field: 'startDayPortion',
    });
  }

  if (endDayPortion !== 'full' && isWeekend(endDate)) {
    throw new StructuredHttpException({
      status: HttpStatus.BAD_REQUEST,
      error: 'Bad Request',
      message: 'End day portion cannot be half-day on a weekend',
      code: LEAVE_ERROR_CODES.HALF_DAY_SPAN_INVALID,
      field: 'endDayPortion',
    });
  }

  if (!isSingleDay && startDayPortion === 'first_half') {
    throw new StructuredHttpException({
      status: HttpStatus.BAD_REQUEST,
      error: 'Bad Request',
      message: 'Start day portion cannot be first_half for multi-day leave',
      code: LEAVE_ERROR_CODES.HALF_DAY_SPAN_INVALID,
      field: 'startDayPortion',
    });
  }

  if (!isSingleDay && endDayPortion === 'second_half') {
    throw new StructuredHttpException({
      status: HttpStatus.BAD_REQUEST,
      error: 'Bad Request',
      message: 'End day portion cannot be second_half for multi-day leave',
      code: LEAVE_ERROR_CODES.HALF_DAY_SPAN_INVALID,
      field: 'endDayPortion',
    });
  }
}
