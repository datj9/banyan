import { and, eq } from 'drizzle-orm';
import type { Db } from '@/db/db.module';
import { leaveBalances } from '@/db/schema';
import { requestedDays } from '@/hr/leave-accrual';
import type { DayPortion } from '@hr/shared';
import type { LeaveStatus } from '@hr/shared';

export type { LeaveStatus } from '@hr/shared';

/**
 * Days to add to leave_balances.used when a leave request transitions
 * between statuses. Positive when entering `approved`, negative when
 * leaving `approved`, zero otherwise (including same-status no-ops).
 */
export function computeLeaveUsedDelta(
  previousStatus: string,
  newStatus: LeaveStatus,
  startDate: Date,
  endDate: Date,
  startDayPortion: DayPortion,
  endDayPortion: DayPortion = 'full',
): number {
  const wasApproved = previousStatus === 'approved';
  const nowApproved = newStatus === 'approved';
  if (wasApproved === nowApproved) return 0;
  const days = requestedDays(startDate, endDate, startDayPortion, endDayPortion);
  return nowApproved ? days : -days;
}

/**
 * Apply a delta to the (employee, year, leaveType) leave-balance row's
 * `used` column. Year is taken from the leave's start date so a Dec→Jan
 * leave consumes from the year it started.
 *
 * No-op when no balance row exists yet — the cron will reconcile via
 * sumUsedDays() on the next accrual run.
 */
export async function applyLeaveUsedDelta(
  db: Db,
  employeeId: string,
  leaveType: string,
  startDate: Date,
  delta: number,
): Promise<void> {
  if (delta === 0) return;
  const year = startDate.getUTCFullYear();
  const [row] = await db
    .select()
    .from(leaveBalances)
    .where(
      and(
        eq(leaveBalances.employeeId, employeeId),
        eq(leaveBalances.year, year),
        eq(leaveBalances.leaveType, leaveType),
      ),
    )
    .limit(1);
  if (!row) return;
  const newUsed = Math.max(0, Number(row.used) + delta);
  await db
    .update(leaveBalances)
    .set({ used: newUsed.toFixed(1), syncedAt: new Date() })
    .where(eq(leaveBalances.id, row.id));
}
