import { Injectable, Logger, Inject } from '@nestjs/common';
import { and, desc, eq, gte, lte } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { DB, type Db } from '@/db/db.module';
import { employees, salaryAccessLog, users } from '@/db/schema';

export type SalaryAuditAction =
  | 'read'
  | 'write'
  | 'bulk_export'
  | 'pay_run_calculate'
  | 'admin_view';

// The full sensitive-data taxonomy logged across the app (HR-42 Phase 6). One
// queryable trail for salary, bank, tax, payslip totals, offer comp, and PII.
export type SensitiveCategory =
  | 'salary'
  | 'bank_account'
  | 'tax_id'
  | 'payslip_totals'
  | 'offer_comp'
  | 'pii_dob'
  | 'pii_address'
  | 'pii_bpjs'
  | 'pii_emergency_contact'
  | 'pii_national_id'
  | 'pii_document'
  | 'employer_bank_account'
  | 'candidate_pii';

export interface SalaryAuditEvent {
  actorId: string;
  employeeId: string; // UUID, or '*' for bulk — stored as WILDCARD_UUID in DB
  fieldName: string; // legacy label, e.g. 'base_salary' | 'pay_run' | 'payslip'
  action: SalaryAuditAction;
  reasonCode: string;
  /** Sensitive-data category — set on all HR-42 writes; legacy rows omit it. */
  category?: SensitiveCategory;
  /** True when the actor is the employee whose data this is (self-service). */
  viewerIsSelf?: boolean;
  ip?: string;
  sessionId?: string;
  mfaAgeSec?: number;
}

export interface AuditRow {
  id: string;
  actorId: string;
  actorName: string | null;
  employeeId: string;
  employeeName: string | null;
  fieldName: string;
  category: string | null;
  action: string;
  reasonCode: string;
  viewerIsSelf: boolean;
  ip: string | null;
  sessionId: string | null;
  mfaAgeSec: number | null;
  at: Date;
}

// Sentinel UUID used when the operation covers all employees (bulk).
// Displayed as '*' in the admin viewer.
export const WILDCARD_UUID = '00000000-0000-0000-0000-000000000000';

@Injectable()
export class SalaryAuditService {
  private readonly logger = new Logger(SalaryAuditService.name);

  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * Write one sensitive-access audit row. FAIL-CLOSED (HR-42): if the insert
   * fails this THROWS, so the caller must abort the sensitive operation rather
   * than return plaintext with no trail. The old best-effort swallow is gone —
   * "no audit row" must never coexist with "data returned" (ISO A.12.4.1).
   *
   * Callers on a sensitive read path must therefore `await record(...)` and let
   * any error propagate (do not wrap in a swallowing try/catch).
   */
  async record(event: SalaryAuditEvent): Promise<void> {
    const employeeId = event.employeeId === '*' ? WILDCARD_UUID : event.employeeId;
    try {
      await this.db.insert(salaryAccessLog).values({
        actorId: event.actorId,
        employeeId,
        fieldName: event.fieldName,
        category: event.category ?? null,
        action: event.action,
        reasonCode: event.reasonCode,
        viewerIsSelf: event.viewerIsSelf ?? false,
        ip: event.ip ?? null,
        sessionId: event.sessionId ?? null,
        mfaAgeSec: event.mfaAgeSec ?? null,
      });
    } catch (err) {
      // Log for ops visibility, then RE-THROW so the read fails closed.
      this.logger.error('sensitive access audit write failed — failing closed', err);
      throw err;
    }
  }

  async list(query: {
    employeeId?: string;
    actorId?: string;
    action?: SalaryAuditAction;
    from?: Date;
    to?: Date;
    limit?: number;
  }): Promise<AuditRow[]> {
    const conds = [];
    if (query.employeeId) conds.push(eq(salaryAccessLog.employeeId, query.employeeId));
    if (query.actorId) conds.push(eq(salaryAccessLog.actorId, query.actorId));
    if (query.action) conds.push(eq(salaryAccessLog.action, query.action));
    if (query.from) conds.push(gte(salaryAccessLog.at, query.from));
    if (query.to) conds.push(lte(salaryAccessLog.at, query.to));

    const where = conds.length === 0 ? undefined : conds.length === 1 ? conds[0] : and(...conds);

    const limit = query.limit ?? 100;
    const actorUser = alias(users, 'actor_user');
    const actorEmp = alias(employees, 'actor_emp');
    const subjectEmp = alias(employees, 'subject_emp');

    const base = this.db
      .select({
        id: salaryAccessLog.id,
        actorId: salaryAccessLog.actorId,
        actorName: actorEmp.fullName,
        employeeId: salaryAccessLog.employeeId,
        employeeName: subjectEmp.fullName,
        fieldName: salaryAccessLog.fieldName,
        category: salaryAccessLog.category,
        action: salaryAccessLog.action,
        reasonCode: salaryAccessLog.reasonCode,
        viewerIsSelf: salaryAccessLog.viewerIsSelf,
        ip: salaryAccessLog.ip,
        sessionId: salaryAccessLog.sessionId,
        mfaAgeSec: salaryAccessLog.mfaAgeSec,
        at: salaryAccessLog.at,
      })
      .from(salaryAccessLog)
      .leftJoin(actorUser, eq(actorUser.id, salaryAccessLog.actorId))
      .leftJoin(actorEmp, eq(actorEmp.id, actorUser.employeeId))
      .leftJoin(subjectEmp, eq(subjectEmp.id, salaryAccessLog.employeeId))
      .orderBy(desc(salaryAccessLog.at));

    const rows = where ? await base.where(where).limit(limit) : await base.limit(limit);

    return rows.map((r) => ({
      ...r,
      employeeId: r.employeeId === WILDCARD_UUID ? '*' : r.employeeId,
      employeeName: r.employeeId === WILDCARD_UUID ? null : r.employeeName,
    }));
  }
}
