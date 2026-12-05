import { Controller, Get, Query, UseGuards, HttpStatus } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { StructuredHttpException } from '@/common/errors/structured-http.exception';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { SalaryAuditService, type SalaryAuditAction } from '@/payroll/audit.service';
import { LeaveAuditService, type LeaveAuditAction } from '@/hr/leave-audit.service';
import { OutboundAuditService, type OutboundAuditStatus } from '@/llm/outbound-audit.service';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';

const AUDIT_ACTIONS: readonly SalaryAuditAction[] = [
  'read',
  'write',
  'bulk_export',
  'pay_run_calculate',
  'admin_view',
];

const LEAVE_AUDIT_ACTIONS: readonly LeaveAuditAction[] = [
  'created',
  'approved',
  'rejected',
  'cancelled',
];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEFAULT_AUDIT_LIMIT = 100;
const MAX_AUDIT_LIMIT = 1000;
const OUTBOUND_STATUSES: readonly OutboundAuditStatus[] = ['success', 'error'];
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

// ── Boundary validation (HR-42 M1) ──────────────────────────────────────────
// These endpoints previously fed raw query params straight into the data layer.
// An unparseable `from`/`to` became an Invalid Date whose `.toISOString()` threw
// a RangeError, and a non-UUID `actor`/`employee` failed the Postgres uuid cast —
// both surfaced as a blunt HTTP 500. Reject malformed input with a clean 400 at
// the controller boundary instead. (Not SQLi — drizzle was already parameterized.)
function rejectAuditParam(message: string, field: string): never {
  throw new StructuredHttpException({
    status: HttpStatus.BAD_REQUEST,
    error: 'Bad Request',
    message,
    code: 'VALIDATION_FAILED',
    field,
  });
}

/** Empty/absent → undefined (no filter). Present but not a UUID → 400. */
export function parseAuditUuid(value: string | undefined, field: string): string | undefined {
  if (value === undefined || value === '') return undefined;
  if (!UUID_RE.test(value)) rejectAuditParam(`${field} must be a valid UUID`, field);
  return value;
}

/**
 * Empty/absent → undefined (no filter). Present but unparseable → 400.
 *
 * A bare date (`2026-06-01`, no time) parses to midnight UTC. For an inclusive
 * *upper* bound (`to`) that would silently exclude the whole named day, so snap
 * a date-only upper bound to end-of-day UTC. A lower bound (`from`) at midnight
 * is already correct. A full timestamp is honoured as-is for either bound.
 */
export function parseAuditDate(
  value: string | undefined,
  field: string,
  bound: 'lower' | 'upper' = 'lower',
): Date | undefined {
  if (value === undefined || value === '') return undefined;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) rejectAuditParam(`${field} must be a valid ISO date`, field);
  if (bound === 'upper' && DATE_ONLY_RE.test(value)) {
    parsed.setUTCHours(23, 59, 59, 999);
  }
  return parsed;
}

/** Empty/absent → default 100. Present but not an integer in 1..1000 → 400. */
export function parseAuditLimit(value: string | undefined): number {
  if (value === undefined || value === '') return DEFAULT_AUDIT_LIMIT;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_AUDIT_LIMIT) {
    rejectAuditParam(`limit must be an integer between 1 and ${MAX_AUDIT_LIMIT}`, 'limit');
  }
  return parsed;
}

/**
 * Empty/absent → undefined (no filter). Present but not a known status → 400.
 * `status` is a free-text column, so an unknown value wouldn't crash — it would
 * silently match nothing. Reject it so callers get a clear 400 instead of an
 * always-empty result, mirroring the enum guard on `action`.
 */
export function parseAuditStatus(value: string | undefined): OutboundAuditStatus | undefined {
  if (value === undefined || value === '') return undefined;
  if (!OUTBOUND_STATUSES.includes(value as OutboundAuditStatus)) {
    rejectAuditParam(`status must be one of ${OUTBOUND_STATUSES.join(', ')}`, 'status');
  }
  return value as OutboundAuditStatus;
}

@ApiTags('admin/audit')
@ApiBearerAuth()
@Controller('admin/audit')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
@Roles('hr', 'system_admin')
export class AuditController {
  constructor(
    private readonly audit: SalaryAuditService,
    private readonly leaveAudit: LeaveAuditService,
    private readonly outboundAudit: OutboundAuditService,
  ) {}

  @Get('salary')
  @RequiresRoute('admin.audit.salary')
  async listSalaryAudit(
    @Query('actor') actor?: string,
    @Query('employee') employee?: string,
    @Query('action') action?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('limit') limit?: string,
  ) {
    const parsedAction =
      action && AUDIT_ACTIONS.includes(action as SalaryAuditAction)
        ? (action as SalaryAuditAction)
        : undefined;

    const rows = await this.audit.list({
      actorId: parseAuditUuid(actor, 'actor'),
      employeeId: parseAuditUuid(employee, 'employee'),
      action: parsedAction,
      from: parseAuditDate(from, 'from'),
      to: parseAuditDate(to, 'to', 'upper'),
      limit: parseAuditLimit(limit),
    });

    return { rows };
  }

  @Get('leave')
  @RequiresRoute('admin.audit.leave')
  async listLeaveAudit(
    @Query('actor') actor?: string,
    @Query('employee') employee?: string,
    @Query('action') action?: string,
    @Query('request') request?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('limit') limit?: string,
  ) {
    const parsedAction =
      action && LEAVE_AUDIT_ACTIONS.includes(action as LeaveAuditAction)
        ? (action as LeaveAuditAction)
        : undefined;

    const rows = await this.leaveAudit.list({
      actorId: parseAuditUuid(actor, 'actor'),
      employeeId: parseAuditUuid(employee, 'employee'),
      leaveRequestId: parseAuditUuid(request, 'request'),
      action: parsedAction,
      from: parseAuditDate(from, 'from'),
      to: parseAuditDate(to, 'to', 'upper'),
      limit: parseAuditLimit(limit),
    });

    return { rows };
  }

  @Get('outbound')
  @RequiresRoute('admin.audit.outbound')
  async listOutboundAudit(
    @Query('provider') provider?: string,
    @Query('operation') operation?: string,
    @Query('actor') actor?: string,
    @Query('status') status?: string,
    @Query('model') model?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('limit') limit?: string,
  ) {
    const rows = await this.outboundAudit.list({
      provider,
      operation,
      actorId: parseAuditUuid(actor, 'actor'),
      status: parseAuditStatus(status),
      modelId: model,
      from: parseAuditDate(from, 'from'),
      to: parseAuditDate(to, 'to', 'upper'),
      limit: parseAuditLimit(limit),
    });

    const total = rows.length;
    const success = rows.filter((r) => r.status === 'success').length;
    const error = total - success;
    const totalCostCents = rows.reduce((sum, r) => sum + (r.costCents ?? 0), 0);
    const avgLatencyMs =
      total > 0 ? Math.round(rows.reduce((sum, r) => sum + r.latencyMs, 0) / total) : null;

    const mappedRows = rows.map((r) => ({
      id: r.id,
      provider: r.provider,
      operation: r.operation,
      actorUserId: r.actorUserId,
      actorName: r.actorName,
      actorEmail: r.actorEmail,
      modelId: r.modelId,
      status: r.status,
      latencyMs: r.latencyMs,
      inputTokens: r.inputTokens,
      outputTokens: r.outputTokens,
      costCents: r.costCents,
      httpStatus: r.httpStatus,
      errorMessage: r.errorMessage,
      metadata: r.metadata,
      createdAt: r.createdAt?.toISOString() ?? '',
    }));

    return {
      rows: mappedRows,
      summary: {
        total,
        success,
        error,
        totalCostCents,
        avgLatencyMs,
      },
    };
  }
}
