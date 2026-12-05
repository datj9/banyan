import { Injectable, Logger, Inject } from '@nestjs/common';
import { and, desc, eq, gte, lte, or, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { DB, type Db } from '@/db/db.module';
import { employees, leaveAuditLog } from '@/db/schema';
import type { LeaveAuditAction } from '@hr/shared';

export type { LeaveAuditAction } from '@hr/shared';

export interface LeaveAuditEvent {
  actorId: string;
  actorRole: string;
  employeeId: string;
  leaveRequestId?: string | null; // now optional — null for admin adjustments
  action: LeaveAuditAction;
  fromStatus?: string | null;
  toStatus?: string | null;
  leaveType?: string | null;
  days?: number | null;
  comment?: string | null;
  ip?: string | null;
}

export interface LeaveAuditRow {
  id: string;
  actorId: string;
  actorName: string | null;
  actorRole: string;
  employeeId: string;
  employeeName: string | null;
  leaveRequestId: string | null;
  action: string;
  fromStatus: string | null;
  toStatus: string | null;
  leaveType: string | null;
  days: number | null;
  comment: string | null;
  ip: string | null;
  at: Date;
}

export interface LeaveAuditQuery {
  employeeId?: string;
  actorId?: string;
  action?: LeaveAuditAction;
  leaveRequestId?: string;
  // When set, results are restricted to rows where the user is either the
  // subject or the actor. Used for the self-service /leave/audit/mine
  // endpoint so non-admin roles only see logs that belong to them.
  scopeToEmployeeId?: string;
  from?: Date;
  to?: Date;
  limit?: number;
}

@Injectable()
export class LeaveAuditService {
  private readonly logger = new Logger(LeaveAuditService.name);

  constructor(@Inject(DB) private readonly db: Db) {}

  async record(event: LeaveAuditEvent): Promise<void> {
    try {
      await this.db.insert(leaveAuditLog).values({
        actorId: event.actorId,
        actorRole: event.actorRole,
        employeeId: event.employeeId,
        leaveRequestId: event.leaveRequestId ?? null,
        action: event.action,
        fromStatus: event.fromStatus ?? null,
        toStatus: event.toStatus ?? null,
        leaveType: event.leaveType ?? null,
        days: event.days != null ? event.days.toFixed(1) : null,
        comment: event.comment?.slice(0, 1000) ?? null,
        ip: event.ip?.slice(0, 64) ?? null,
      });
    } catch (err) {
      // Never let an audit-write failure break the user-visible flow.
      this.logger.error('leave audit write failed', err);
    }
  }

  async list(query: LeaveAuditQuery): Promise<LeaveAuditRow[]> {
    const conds: SQL[] = [];
    if (query.employeeId) conds.push(eq(leaveAuditLog.employeeId, query.employeeId));
    if (query.actorId) conds.push(eq(leaveAuditLog.actorId, query.actorId));
    if (query.action) conds.push(eq(leaveAuditLog.action, query.action));
    if (query.leaveRequestId) conds.push(eq(leaveAuditLog.leaveRequestId, query.leaveRequestId));
    if (query.from) conds.push(gte(leaveAuditLog.at, query.from));
    if (query.to) conds.push(lte(leaveAuditLog.at, query.to));
    if (query.scopeToEmployeeId) {
      const scoped = or(
        eq(leaveAuditLog.employeeId, query.scopeToEmployeeId),
        eq(leaveAuditLog.actorId, query.scopeToEmployeeId),
      );
      if (scoped) conds.push(scoped);
    }

    const where = conds.length === 0 ? undefined : conds.length === 1 ? conds[0] : and(...conds);
    const limit = query.limit ?? 100;
    const actorEmp = alias(employees, 'actor_emp');
    const subjectEmp = alias(employees, 'subject_emp');

    const base = this.db
      .select({
        id: leaveAuditLog.id,
        actorId: leaveAuditLog.actorId,
        actorName: actorEmp.fullName,
        actorRole: leaveAuditLog.actorRole,
        employeeId: leaveAuditLog.employeeId,
        employeeName: subjectEmp.fullName,
        leaveRequestId: leaveAuditLog.leaveRequestId,
        action: leaveAuditLog.action,
        fromStatus: leaveAuditLog.fromStatus,
        toStatus: leaveAuditLog.toStatus,
        leaveType: leaveAuditLog.leaveType,
        days: leaveAuditLog.days,
        comment: leaveAuditLog.comment,
        ip: leaveAuditLog.ip,
        at: leaveAuditLog.at,
      })
      .from(leaveAuditLog)
      .leftJoin(actorEmp, eq(actorEmp.id, leaveAuditLog.actorId))
      .leftJoin(subjectEmp, eq(subjectEmp.id, leaveAuditLog.employeeId))
      .orderBy(desc(leaveAuditLog.at));

    const rows = where ? await base.where(where).limit(limit) : await base.limit(limit);
    return rows.map((r) => ({
      ...r,
      days: r.days != null ? Number(r.days) : null,
    }));
  }
}
