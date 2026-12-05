/**
 * Travel expense audit service (HR-23).
 *
 * Writes rows to travel_expense_audit_log for ISO 27001 A.12.4 compliance.
 * Every state transition on a travel expense line or trip-level settlement
 * event must go through writeTravelExpenseAudit().
 *
 * This is a separate service from LeaveAuditService because the table schema,
 * event vocabulary, and data shape are distinct. KISS over DRY (paradigms.md).
 * Audit failures never break the user-visible flow — errors are swallowed
 * after logging so a DB hiccup on the audit table does not roll back the
 * main transaction.
 */

import { Injectable, Logger, Inject } from '@nestjs/common';
import { DB, type Db } from '@/db/db.module';
import { travelExpenseAuditLog } from '@/db/schema';

export type TravelAuditAction =
  | 'created'
  | 'edited'
  | 'submitted'
  | 'approved'
  | 'change_requested'
  | 'voided'
  | 'trip_canceled';

export interface TravelAuditEvent {
  actorId: string;
  /** users.id of the session that triggered the action. Null for system events. */
  actorUserId?: string | null;
  actorRole: string;
  employeeId: string;
  tripId: string;
  expenseLineId?: string | null;
  action: TravelAuditAction;
  fromStatus?: string | null;
  toStatus?: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  comment?: string | null;
  ip?: string | null;
}

@Injectable()
export class TravelExpenseAuditService {
  private readonly logger = new Logger(TravelExpenseAuditService.name);

  constructor(@Inject(DB) private readonly db: Db) {}

  async write(event: TravelAuditEvent): Promise<void> {
    try {
      await this.db.insert(travelExpenseAuditLog).values({
        actorId: event.actorId,
        actorUserId: event.actorUserId ?? null,
        actorRole: event.actorRole,
        employeeId: event.employeeId,
        tripId: event.tripId,
        expenseLineId: event.expenseLineId ?? null,
        action: event.action,
        fromStatus: event.fromStatus ?? null,
        toStatus: event.toStatus ?? null,
        before: event.before ?? null,
        after: event.after ?? null,
        comment: event.comment?.slice(0, 1000) ?? null,
        ip: event.ip?.slice(0, 64) ?? null,
      });
    } catch (err) {
      // Never let an audit-write failure break the user-visible flow.
      this.logger.error('travel expense audit write failed', err);
    }
  }
}
