// Request-context helper for sensitive-access auditing (HR-42 Phase 6).
//
// Every sensitive read instruments with one call:
//   await this.audit.record(
//     auditEvent(req, {
//       employeeId, category, fieldName, action: 'read', reasonCode,
//       ownerUserId,   // optional: the user who OWNS this data; sets viewerIsSelf
//     }),
//   );
//
// This keeps actor/ip/session derivation consistent across the ~31 sensitive
// endpoints and makes "employee viewing their own data" auditable via the
// viewerIsSelf flag (goal: log system_admin AND employee-self reads alike).

import type {
  SalaryAuditAction,
  SalaryAuditEvent,
  SensitiveCategory,
} from '@/payroll/audit.service';

/** Minimal request shape the helper reads — matches JwtStrategy's req.user. */
export interface AuditableRequest {
  user?: { id: string; email?: string; role?: string };
  ip?: string;
  headers?: Record<string, unknown>;
  /**
   * Seconds since the actor's last TOTP step-up, stamped by StepUpContextInterceptor
   * when a valid `X-Step-Up` header is present. Undefined when the actor hasn't
   * stepped up (the common case today — the gate is not yet enforced).
   */
  stepUpAgeSec?: number;
}

export interface AuditEventInput {
  /** Subject employee UUID, or '*' for bulk. */
  employeeId: string;
  category: SensitiveCategory;
  fieldName: string;
  action: SalaryAuditAction;
  reasonCode: string;
  /**
   * The user id that OWNS this data. When equal to the actor, the row is
   * flagged viewerIsSelf=true (an employee reading their own record). Omit for
   * staff/admin reads of someone else's data.
   */
  ownerUserId?: string;
  /** Seconds since the actor's last TOTP step-up, if known (Phase 2). */
  mfaAgeSec?: number;
}

function clientIp(req: AuditableRequest): string | undefined {
  const fwd = req.headers?.['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) return fwd.split(',')[0]?.trim();
  return req.ip;
}

/** Build a fully-populated SalaryAuditEvent from the request + the read context. */
export function auditEvent(req: AuditableRequest, input: AuditEventInput): SalaryAuditEvent {
  const actorId = req.user?.id;
  if (!actorId) {
    // No authenticated actor on a sensitive read is itself a fail-closed condition.
    throw new Error('auditEvent: missing authenticated actor on a sensitive-access path');
  }
  return {
    actorId,
    employeeId: input.employeeId,
    fieldName: input.fieldName,
    category: input.category,
    action: input.action,
    reasonCode: input.reasonCode,
    viewerIsSelf: input.ownerUserId !== undefined && input.ownerUserId === actorId,
    ip: clientIp(req),
    // Prefer an explicit per-call value; otherwise use the step-up freshness the
    // interceptor stamped from the X-Step-Up header (undefined if none).
    mfaAgeSec: input.mfaAgeSec ?? req.stepUpAgeSec,
  };
}
