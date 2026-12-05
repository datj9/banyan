import { Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { type Db } from '@/db/db.module';
import { businessTravelRequests, employees, leaveRequests, reimbursementClaims } from '@/db/schema';
import {
  applyLeaveUsedDelta,
  computeLeaveUsedDelta,
  type LeaveStatus,
} from '@/hr/leave-balance-helpers';
import type { DayPortion } from '@/hr/leave-accrual';

export type WorkflowSubjectStatus =
  | 'approved'
  | 'rejected'
  | 'cancelled'
  | 'change_requested'
  | 'pending';

/**
 * Payload returned when a leave request is approved, containing the data
 * needed for Google Calendar sync.
 */
export interface CalendarSyncPayload {
  leaveRow: {
    id: string;
    employeeId: string;
    leaveType: string;
    startDate: Date;
    endDate: Date;
    dayPortion: string;
    sourceType: string;
  };
  employeeRow: {
    id: string;
    email: string;
    fullName: string;
  } | null;
}

export async function syncWorkflowSubjectStatus(
  db: Db,
  requestType: string,
  subjectId: string,
  status: WorkflowSubjectStatus,
  logger: Pick<Logger, 'warn'> = new Logger('WorkflowSubjectAdapter'),
): Promise<CalendarSyncPayload | null> {
  if (requestType === 'reimbursement') {
    await db
      .update(reimbursementClaims)
      .set({ status })
      .where(eq(reimbursementClaims.id, subjectId));
    return null;
  }

  if (requestType === 'leave') {
    return syncLeaveStatus(db, subjectId, status);
  }

  if (requestType === 'travel') {
    await syncTravelStatus(db, subjectId, status, logger);
  }

  return null;
}

async function syncLeaveStatus(
  db: Db,
  subjectId: string,
  status: WorkflowSubjectStatus,
): Promise<CalendarSyncPayload | null> {
  const [previous] = await db
    .select({
      status: leaveRequests.status,
      employeeId: leaveRequests.employeeId,
      leaveType: leaveRequests.leaveType,
      startDate: leaveRequests.startDate,
      endDate: leaveRequests.endDate,
      dayPortion: leaveRequests.dayPortion,
    })
    .from(leaveRequests)
    .where(eq(leaveRequests.id, subjectId))
    .limit(1);

  await db.update(leaveRequests).set({ status }).where(eq(leaveRequests.id, subjectId));

  if (previous) {
    const delta = computeLeaveUsedDelta(
      previous.status,
      status as LeaveStatus,
      previous.startDate,
      previous.endDate,
      previous.dayPortion as DayPortion,
    );
    await applyLeaveUsedDelta(
      db,
      previous.employeeId,
      previous.leaveType,
      previous.startDate,
      delta,
    );
  }

  if (status !== 'approved' || !previous) return null;

  const [empRow] = await db
    .select({ id: employees.id, email: employees.email, fullName: employees.fullName })
    .from(employees)
    .where(eq(employees.id, previous.employeeId))
    .limit(1);

  const [updatedLeave] = await db
    .select()
    .from(leaveRequests)
    .where(eq(leaveRequests.id, subjectId))
    .limit(1);

  return { leaveRow: updatedLeave!, employeeRow: empRow ?? null };
}

async function syncTravelStatus(
  db: Db,
  subjectId: string,
  status: WorkflowSubjectStatus,
  logger: Pick<Logger, 'warn'>,
): Promise<void> {
  const validStatuses = ['pending', 'approved', 'rejected', 'cancelled'] as const;
  if (!validStatuses.includes(status as (typeof validStatuses)[number])) {
    logger.warn(
      `[workflow] syncSubjectStatus received invalid travel status "${status}" for subject ${subjectId} — skipping DB write`,
    );
    return;
  }

  await db
    .update(businessTravelRequests)
    .set({ status: status as (typeof validStatuses)[number] })
    .where(eq(businessTravelRequests.id, subjectId));
}
