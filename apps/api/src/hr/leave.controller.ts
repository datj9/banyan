import {
  Controller,
  Get,
  Post,
  Body,
  Query,
  Req,
  UseGuards,
  Param,
  HttpCode,
  NotFoundException,
  ForbiddenException,
  Inject,
  HttpStatus,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { eq, desc, and, or, sql, isNull, gte, lte } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import {
  leaveRequests,
  employees,
  leaveBalances,
  employeeLeaveOverrides,
  leaveRequestAttachments,
  costCenters,
} from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { CreateLeaveDto, DecideDto } from '@/hr/dto';
import { StructuredHttpException } from '@/common/errors/structured-http.exception';
import { LEAVE_ERROR_CODES } from '@/common/errors/leave-error-codes';
import { WorkflowService } from '@/workflow/workflow.service';
import { LeaveAccrualSyncService } from '@/hr/leave-accrual-sync.service';
import { LeaveAuditService, type LeaveAuditAction } from '@/hr/leave-audit.service';
import { isWeekend, requestedDays, hasAnyWorkingDay, type DayPortion } from '@/hr/leave-accrual';
import { GoogleCalendarSyncService } from '@/google-calendar/google-calendar-sync.service';
import { HolidaysService } from '@/hr/holidays/holidays.service';
import { ensureEmployee } from '@/hr/employee-context';
import { AuthedRequest } from '@/common/effective-roles';
import { canViewRequestAsApprover } from '@/common/approver-scope';

interface BalanceView {
  id: string;
  total: number;
  used: number;
  balance: number;
}

function dateKeysInRange(
  startDate: Date,
  endDate: Date,
  monthStart: Date,
  monthEnd: Date,
): string[] {
  const keys: string[] = [];
  const start = new Date(Math.max(startDate.getTime(), monthStart.getTime()));
  const end = new Date(Math.min(endDate.getTime(), monthEnd.getTime()));
  const cur = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()));
  const stop = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()));
  while (cur <= stop) {
    keys.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return keys;
}

@ApiTags('leave')
@ApiBearerAuth()
@Controller('leave')
@UseGuards(JwtAuthGuard, RolesGuard)
export class LeaveController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly wf: WorkflowService,
    private readonly accrualSync: LeaveAccrualSyncService,
    private readonly audit: LeaveAuditService,
    private readonly calendarSync: GoogleCalendarSyncService,
    private readonly holidaysSvc: HolidaysService,
  ) {}

  @Get('audit/mine')
  async myAudit(
    @Req() req: AuthedRequest,
    @Query('action') action?: string,
    @Query('limit') limit?: string,
  ) {
    const emp = await ensureEmployee(this.db, req.user.email);
    const parsedAction = isLeaveAuditAction(action) ? action : undefined;
    const rows = await this.audit.list({
      scopeToEmployeeId: emp.id,
      action: parsedAction,
      limit: clampLimit(limit, 50, 200),
    });
    return { rows };
  }

  @Get('balances')
  async balances(@Req() req: AuthedRequest): Promise<{ balances: BalanceView[] }> {
    const emp = await ensureEmployee(this.db, req.user.email);
    const year = new Date().getUTCFullYear();
    let rows = await this.db
      .select()
      .from(leaveBalances)
      .where(
        and(
          eq(leaveBalances.employeeId, emp.id),
          eq(leaveBalances.year, year),
          // AC2.2 — exclude leave types soft-deleted from the policy
          isNull(leaveBalances.removedFromPolicyAt),
        ),
      );

    if (rows.length === 0) {
      // Cold start: snapshot doesn't exist yet. Compute on-demand and persist
      // so subsequent reads are instant. This is a fallback, not the steady
      // state — the cron normally seeds the row on accrual day each month.
      const policies = await this.accrualSync.loadPolicies();
      await this.accrualSync.syncAll(new Date(), policies);
      rows = await this.db
        .select()
        .from(leaveBalances)
        .where(
          and(
            eq(leaveBalances.employeeId, emp.id),
            eq(leaveBalances.year, year),
            // AC2.2 — exclude leave types soft-deleted from the policy
            isNull(leaveBalances.removedFromPolicyAt),
          ),
        );
    }

    const overrides = await this.db
      .select()
      .from(employeeLeaveOverrides)
      .where(
        and(eq(employeeLeaveOverrides.employeeId, emp.id), eq(employeeLeaveOverrides.year, year)),
      );

    return { balances: mergeBalances(rows, overrides) };
  }

  @Get()
  async listMine(@Req() req: AuthedRequest) {
    const emp = await ensureEmployee(this.db, req.user.email);
    const rows = await this.db
      .select()
      .from(leaveRequests)
      .where(eq(leaveRequests.employeeId, emp.id))
      .orderBy(desc(leaveRequests.submittedAt));
    return { requests: rows };
  }

  @Get('team-today')
  async teamToday(@Req() req: AuthedRequest) {
    const emp = await ensureEmployee(this.db, req.user.email);
    if (!emp.costCenterId) return { costCenter: null, requests: [] };

    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayEnd = new Date(todayStart.getTime() + 86_400_000 - 1);

    const rows = await this.db
      .select({
        id: leaveRequests.id,
        employeeId: employees.id,
        employeeName: employees.fullName,
        employeeCode: employees.employeeCode,
        leaveType: leaveRequests.leaveType,
        startDate: leaveRequests.startDate,
        endDate: leaveRequests.endDate,
        dayPortion: leaveRequests.dayPortion,
        startDayPortion: leaveRequests.startDayPortion,
        endDayPortion: leaveRequests.endDayPortion,
        costCenterId: costCenters.id,
        costCenterName: costCenters.name,
      })
      .from(leaveRequests)
      .innerJoin(employees, eq(employees.id, leaveRequests.employeeId))
      .leftJoin(costCenters, eq(costCenters.id, employees.costCenterId))
      .where(
        and(
          eq(leaveRequests.status, 'approved'),
          eq(employees.active, true),
          eq(employees.costCenterId, emp.costCenterId),
          lte(leaveRequests.startDate, todayEnd),
          gte(leaveRequests.endDate, todayStart),
        ),
      )
      .orderBy(employees.fullName, leaveRequests.startDate);

    return {
      costCenter: rows[0]?.costCenterId
        ? { id: rows[0].costCenterId, name: rows[0].costCenterName }
        : null,
      requests: rows.map(
        ({ costCenterId: _costCenterId, costCenterName: _costCenterName, ...row }) => row,
      ),
    };
  }

  /**
   * Employee leave calendar: returns own leave + cost-center teammates' approved leave.
   * GET /leave/calendar?year=YYYY&month=1-12
   */
  @Get('calendar')
  async calendar(@Req() req: AuthedRequest, @Query() query: { year: string; month: string }) {
    const emp = await ensureEmployee(this.db, req.user.email);
    const year = parseInt(query.year, 10);
    const month = parseInt(query.month, 10);

    if (isNaN(year) || isNaN(month) || month < 1 || month > 12) {
      return { days: {} };
    }

    // Build month bounds
    const monthStart = new Date(Date.UTC(year, month - 1, 1));
    const monthEnd = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999));

    // Query own leave (all statuses) + teammates' approved leave
    const conditions: ReturnType<typeof and>[] = [
      lte(leaveRequests.startDate, monthEnd),
      gte(leaveRequests.endDate, monthStart),
    ];

    if (emp.costCenterId) {
      // Get own leave (any status) OR teammates' approved leave
      const rows = await this.db
        .select({
          id: leaveRequests.id,
          employeeId: employees.id,
          employeeName: employees.fullName,
          employeeCode: employees.employeeCode,
          leaveType: leaveRequests.leaveType,
          startDate: leaveRequests.startDate,
          endDate: leaveRequests.endDate,
          dayPortion: leaveRequests.dayPortion,
          startDayPortion: leaveRequests.startDayPortion,
          endDayPortion: leaveRequests.endDayPortion,
          status: leaveRequests.status,
          isOwn: sql<boolean>`${employees.id} = ${emp.id}`,
        })
        .from(leaveRequests)
        .innerJoin(employees, eq(employees.id, leaveRequests.employeeId))
        .where(
          and(
            ...conditions,
            or(
              and(eq(employees.id, emp.id)),
              and(
                eq(employees.costCenterId, emp.costCenterId),
                eq(employees.active, true),
                eq(leaveRequests.status, 'approved'),
              ),
            ),
          ),
        )
        .orderBy(employees.fullName, leaveRequests.startDate);

      // Build days map (clamped to requested month, UTC)
      const days: Record<string, typeof rows> = {};
      for (const row of rows) {
        for (const dateKey of dateKeysInRange(row.startDate, row.endDate, monthStart, monthEnd)) {
          if (!days[dateKey]) days[dateKey] = [];
          days[dateKey].push(row);
        }
      }
      return { days };
    }

    // No cost center - return own leave only
    const rows = await this.db
      .select({
        id: leaveRequests.id,
        employeeId: employees.id,
        employeeName: employees.fullName,
        employeeCode: employees.employeeCode,
        leaveType: leaveRequests.leaveType,
        startDate: leaveRequests.startDate,
        endDate: leaveRequests.endDate,
        dayPortion: leaveRequests.dayPortion,
        startDayPortion: leaveRequests.startDayPortion,
        endDayPortion: leaveRequests.endDayPortion,
        status: leaveRequests.status,
        isOwn: sql<boolean>`true`,
      })
      .from(leaveRequests)
      .innerJoin(employees, eq(employees.id, leaveRequests.employeeId))
      .where(and(...conditions, eq(employees.id, emp.id)))
      .orderBy(leaveRequests.startDate);

    const days: Record<string, typeof rows> = {};
    for (const row of rows) {
      for (const dateKey of dateKeysInRange(row.startDate, row.endDate, monthStart, monthEnd)) {
        if (!days[dateKey]) days[dateKey] = [];
        days[dateKey].push(row);
      }
    }
    return { days };
  }

  @Get(':id')
  async detail(@Req() req: AuthedRequest, @Param('id') id: string) {
    const [row] = await this.db
      .select()
      .from(leaveRequests)
      .where(eq(leaveRequests.id, id))
      .limit(1);
    if (!row) throw new NotFoundException();

    const callerRoles = [req.user.role, ...(req.user.extraRoles ?? [])];
    const callerEmployee = await this.db
      .select({ id: employees.id })
      .from(employees)
      .where(sql`lower(${employees.email}) = lower(${req.user.email})`)
      .limit(1);
    const callerEmployeeId = callerEmployee[0]?.id ?? null;

    const allowed = await canViewRequestAsApprover(this.db, {
      callerEmployeeId,
      callerUserId: req.user.id,
      callerRoles,
      targetEmployeeId: row.employeeId,
      workflowReference: { requestType: 'leave', subjectId: row.id },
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

    const attachments = await this.db
      .select()
      .from(leaveRequestAttachments)
      .where(eq(leaveRequestAttachments.leaveRequestId, id));

    return { request: row, employee: employee ?? null, attachments };
  }

  @Post()
  async create(@Req() req: AuthedRequest, @Body() dto: CreateLeaveDto) {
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

    // Reject ranges where every day is a weekend or public holiday. The
    // half-portion floor in requestedDays would otherwise let a holiday-only
    // request silently consume 0.5 days against the balance.
    if (!hasAnyWorkingDay(start, end, holidays)) {
      throw new StructuredHttpException({
        status: HttpStatus.BAD_REQUEST,
        error: 'Bad Request',
        message: 'Leave request must include at least one working day',
        code: LEAVE_ERROR_CODES.HOLIDAY_ONLY_INVALID,
        field: 'startDate',
      });
    }

    // Probation gate: anyone still on probation can't request annual leave.
    // Other leave types (sick, bereave, maternity) are intentionally allowed
    // since they reflect real-world urgency that doesn't wait for tenure.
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

    // Non-negative gate. Check the live snapshot for this leave type.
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
    // Keep derived halfDay boolean in workflow context so stored templates
    // that condition on halfDay: true/false continue to match (AC3.2).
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

  @Post(':id/cancel')
  @HttpCode(200)
  async cancel(@Req() req: AuthedRequest, @Param('id') id: string, @Body() dto: DecideDto) {
    const [request] = await this.db
      .select()
      .from(leaveRequests)
      .where(eq(leaveRequests.id, id))
      .limit(1);
    if (!request) throw new NotFoundException();
    const emp = await ensureEmployee(this.db, req.user.email);
    await this.wf.cancelBySubject({
      requestType: 'leave',
      subjectId: request.id,
      submittedByEmployeeId: request.employeeId,
      byUserId: req.user.id,
      byUserRole: req.user.role,
      byEmployeeId: emp.id,
      comment: dto.comment,
    });
    const [updated] = await this.db
      .select()
      .from(leaveRequests)
      .where(eq(leaveRequests.id, id))
      .limit(1);
    // Balance reversal (when an approved leave is cancelled) is handled
    // inside syncSubjectStatus via applyLeaveUsedDelta — no manual subtract here.

    if (updated) {
      const cancelHolidays = await this.holidaysSvc.holidaySetForSpan(
        emp.countryCode,
        updated.startDate,
        updated.endDate,
      );
      await this.audit.record({
        actorId: req.user.id,
        actorRole: req.user.role,
        employeeId: updated.employeeId,
        leaveRequestId: updated.id,
        action: 'cancelled',
        fromStatus: request.status,
        toStatus: updated.status,
        leaveType: updated.leaveType,
        days: requestedDays(
          updated.startDate,
          updated.endDate,
          resolveStartDayPortion(updated),
          resolveEndDayPortion(updated),
          cancelHolidays,
        ),
        comment: dto.comment ?? null,
        ip: req.ip ?? null,
      });

      // Remove calendar event if one was created (fire-and-forget)
      this.calendarSync.onLeaveCancelledOrRejected(updated).catch(() => {});
    }

    return { request: updated };
  }

  @Post(':id/approve')
  @Roles('hr', 'manager', 'director', 'system_admin')
  @HttpCode(200)
  async approve(@Req() req: AuthedRequest, @Param('id') id: string, @Body() dto: DecideDto) {
    const [existing] = await this.db
      .select()
      .from(leaveRequests)
      .where(eq(leaveRequests.id, id))
      .limit(1);
    if (!existing) throw new NotFoundException();
    if (existing.status === 'approved') return { request: existing };

    const [approveEmpRow] = await this.db
      .select({ countryCode: employees.countryCode })
      .from(employees)
      .where(eq(employees.id, existing.employeeId))
      .limit(1);
    const approveHolidays = await this.holidaysSvc.holidaySetForSpan(
      approveEmpRow?.countryCode,
      existing.startDate,
      existing.endDate,
    );
    const days = requestedDays(
      existing.startDate,
      existing.endDate,
      resolveStartDayPortion(existing),
      resolveEndDayPortion(existing),
      approveHolidays,
    );
    await this.assertSufficientBalance(existing.employeeId, existing.leaveType, days);

    const [row] = await this.db
      .update(leaveRequests)
      .set({ status: 'approved' })
      .where(eq(leaveRequests.id, id))
      .returning();
    if (!row) throw new NotFoundException();

    await this.adjustUsed(row.employeeId, row.leaveType, row.startDate, days);
    await this.audit.record({
      actorId: req.user.id,
      actorRole: req.user.role,
      employeeId: row.employeeId,
      leaveRequestId: row.id,
      action: 'approved',
      fromStatus: existing.status,
      toStatus: row.status,
      leaveType: row.leaveType,
      days,
      comment: dto.comment ?? null,
      ip: req.ip ?? null,
    });

    // Sync to Google Calendar (fire-and-forget — never blocks approval)
    const approvedEmp = await this.db
      .select({ id: employees.id, email: employees.email, fullName: employees.fullName })
      .from(employees)
      .where(eq(employees.id, row.employeeId))
      .limit(1)
      .then((rows) => rows[0]);
    if (approvedEmp) {
      this.calendarSync.onLeaveApproved(row, approvedEmp).catch(() => {});
    }

    return { request: row };
  }

  @Post(':id/reject')
  @Roles('hr', 'manager', 'director', 'system_admin')
  @HttpCode(200)
  async reject(@Req() req: AuthedRequest, @Param('id') id: string, @Body() dto: DecideDto) {
    const [existing] = await this.db
      .select()
      .from(leaveRequests)
      .where(eq(leaveRequests.id, id))
      .limit(1);
    if (!existing) throw new NotFoundException();
    const wasApproved = existing.status === 'approved';

    const [row] = await this.db
      .update(leaveRequests)
      .set({ status: 'rejected' })
      .where(eq(leaveRequests.id, id))
      .returning();
    if (!row) throw new NotFoundException();

    const [rejectEmpRow] = await this.db
      .select({ countryCode: employees.countryCode })
      .from(employees)
      .where(eq(employees.id, row.employeeId))
      .limit(1);
    const rejectHolidays = await this.holidaysSvc.holidaySetForSpan(
      rejectEmpRow?.countryCode,
      row.startDate,
      row.endDate,
    );

    if (wasApproved) {
      const days = requestedDays(
        row.startDate,
        row.endDate,
        resolveStartDayPortion(row),
        resolveEndDayPortion(row),
        rejectHolidays,
      );
      await this.adjustUsed(row.employeeId, row.leaveType, row.startDate, -days);
    }
    await this.audit.record({
      actorId: req.user.id,
      actorRole: req.user.role,
      employeeId: row.employeeId,
      leaveRequestId: row.id,
      action: 'rejected',
      fromStatus: existing.status,
      toStatus: row.status,
      leaveType: row.leaveType,
      days: requestedDays(
        row.startDate,
        row.endDate,
        resolveStartDayPortion(row),
        resolveEndDayPortion(row),
        rejectHolidays,
      ),
      comment: dto.comment ?? null,
      ip: req.ip ?? null,
    });

    // Remove calendar event if one was created (fire-and-forget)
    this.calendarSync.onLeaveCancelledOrRejected(row).catch(() => {});

    return { request: row };
  }

  // ── helpers ────────────────────────────────────────────────────────────────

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
            // Soft-deleted slugs are no longer requestable. Filtering here
            // makes computeAvailableDays see `undefined` so the request is
            // blocked with INSUFFICIENT_BALANCE instead of charging against
            // a row that the active policy no longer recognises.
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

  /**
   * Add (or subtract) days from the balance row's `used` column. Uses the
   * leave's start-date year so a Dec 30 → Jan 2 leave consumes from the year
   * it started in (consistent with how human HR teams count it).
   */
  private async adjustUsed(
    employeeId: string,
    leaveType: string,
    startDate: Date,
    deltaDays: number,
  ): Promise<void> {
    const year = startDate.getUTCFullYear();
    const [row] = await this.db
      .select()
      .from(leaveBalances)
      .where(
        and(
          eq(leaveBalances.employeeId, employeeId),
          eq(leaveBalances.year, year),
          eq(leaveBalances.leaveType, leaveType),
          // Skip soft-deleted rows. If a request was approved for a slug
          // that HR has since removed, leave the row's used count alone —
          // the next syncOne recomputes used from leave_requests anyway.
          isNull(leaveBalances.removedFromPolicyAt),
        ),
      )
      .limit(1);

    if (!row) {
      // No snapshot yet, or the slug was soft-deleted — defer to next sync.
      // Approval is still recorded on the request itself, and the cron's
      // used recomputation will catch up.
      return;
    }

    const newUsed = Math.max(0, Number(row.used) + deltaDays);
    await this.db
      .update(leaveBalances)
      .set({ used: newUsed.toFixed(1), syncedAt: new Date() })
      .where(eq(leaveBalances.id, row.id));
  }
}

interface BalanceRow {
  leaveType: string;
  accrued: string;
  used: string;
  carriedIn: string;
}

interface OverrideRow {
  leaveType: string;
  quotaOverride: string | null;
  adjustment: string | null;
}

interface LeaveRequestPortions {
  dayPortion: string;
  startDayPortion: string | null;
  endDayPortion: string | null;
}

function resolveStartDayPortion(request: LeaveRequestPortions): DayPortion {
  return (request.startDayPortion ?? request.dayPortion) as DayPortion;
}

function resolveEndDayPortion(request: LeaveRequestPortions): DayPortion {
  return (request.endDayPortion ?? 'full') as DayPortion;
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

/**
 * Read-time application of admin overrides on top of the policy-derived
 * snapshot. `quotaOverride` (when set) replaces `accrued` for the year, so
 * the user immediately sees the new entitlement. `adjustment` is an
 * additive ± delta. `carriedIn` and `used` always apply as-is.
 */
export function computeAvailableDays(
  balance: BalanceRow | undefined,
  override: OverrideRow | undefined,
): number {
  const quotaOverride = override?.quotaOverride != null ? Number(override.quotaOverride) : null;
  const adjustment = override?.adjustment != null ? Number(override.adjustment) : 0;
  const accrued = balance ? Number(balance.accrued) : 0;
  const used = balance ? Number(balance.used) : 0;
  const carried = balance ? Number(balance.carriedIn) : 0;

  const effectiveAccrued = quotaOverride ?? accrued;
  return effectiveAccrued + carried + adjustment - used;
}

function buildBalanceView(
  leaveType: string,
  balance: BalanceRow | undefined,
  override: OverrideRow | undefined,
): BalanceView {
  const used = balance ? Number(balance.used) : 0;
  const available = computeAvailableDays(balance, override);
  // `total` is what the user perceives as their entitlement *before*
  // subtracting used — so add `used` back to `available` to recover it.
  const total = available + used;
  return {
    id: leaveType,
    total,
    used,
    balance: Math.max(0, available),
  };
}

export function mergeBalances(
  balanceRows: BalanceRow[],
  overrideRows: OverrideRow[],
): BalanceView[] {
  const balanceMap = new Map(balanceRows.map((row) => [row.leaveType, row]));
  const overrideMap = new Map(overrideRows.map((row) => [row.leaveType, row]));
  const types = new Set<string>([...balanceMap.keys(), ...overrideMap.keys()]);
  return Array.from(types).map((leaveType) =>
    buildBalanceView(leaveType, balanceMap.get(leaveType), overrideMap.get(leaveType)),
  );
}

function isLeaveAuditAction(value: unknown): value is LeaveAuditAction {
  return (
    value === 'created' || value === 'approved' || value === 'rejected' || value === 'cancelled'
  );
}

function clampLimit(input: string | undefined, fallback: number, max: number): number {
  if (!input) return fallback;
  const parsed = Number(input);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.min(max, Math.floor(parsed));
}

// Re-exported for backward compatibility — callers that import from this module continue to work.
export { ensureEmployee } from '@/hr/employee-context';
