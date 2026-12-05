import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, desc, gte, lte } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { outboundRequestLog, users, employees } from '@/db/schema';

export type OutboundAuditStatus = 'success' | 'error';

export interface OutboundAuditListFilters {
  provider?: string;
  operation?: string;
  actorId?: string;
  status?: OutboundAuditStatus;
  modelId?: string;
  from?: Date;
  to?: Date;
  limit?: number;
}

export interface OutboundAuditBase {
  provider: string;
  operation: string;
  actorUserId?: string | null;
  modelId?: string | null;
  latencyMs: number;
  inputTokens?: number | null;
  outputTokens?: number | null;
  costCents?: number | null;
  httpStatus?: number | null;
  metadata?: Record<string, unknown> | null;
}

export interface OutboundAuditFailure extends OutboundAuditBase {
  error: unknown;
}

@Injectable()
export class OutboundAuditService {
  private readonly logger = new Logger(OutboundAuditService.name);

  constructor(@Inject(DB) private readonly db: Db) {}

  async recordSuccess(input: OutboundAuditBase): Promise<void> {
    await this.insert({ ...input, status: 'success', errorMessage: null });
  }

  async recordFailure(input: OutboundAuditFailure): Promise<void> {
    await this.insert({ ...input, status: 'error', errorMessage: errorMessage(input.error) });
  }

  async list(filters: OutboundAuditListFilters) {
    const conditions: ReturnType<typeof eq | typeof and>[] = [];

    if (filters.provider) {
      conditions.push(eq(outboundRequestLog.provider, filters.provider));
    }
    if (filters.operation) {
      conditions.push(eq(outboundRequestLog.operation, filters.operation));
    }
    if (filters.actorId) {
      conditions.push(eq(outboundRequestLog.actorUserId, filters.actorId));
    }
    if (filters.status) {
      conditions.push(eq(outboundRequestLog.status, filters.status));
    }
    if (filters.modelId) {
      conditions.push(eq(outboundRequestLog.modelId, filters.modelId));
    }
    if (filters.from) {
      conditions.push(gte(outboundRequestLog.createdAt, filters.from));
    }
    if (filters.to) {
      conditions.push(lte(outboundRequestLog.createdAt, filters.to));
    }

    const limit = Math.min(filters.limit ?? 100, 1000);

    const query = this.db
      .select({
        id: outboundRequestLog.id,
        provider: outboundRequestLog.provider,
        operation: outboundRequestLog.operation,
        actorUserId: outboundRequestLog.actorUserId,
        modelId: outboundRequestLog.modelId,
        status: outboundRequestLog.status,
        latencyMs: outboundRequestLog.latencyMs,
        inputTokens: outboundRequestLog.inputTokens,
        outputTokens: outboundRequestLog.outputTokens,
        costCents: outboundRequestLog.costCents,
        httpStatus: outboundRequestLog.httpStatus,
        errorMessage: outboundRequestLog.errorMessage,
        metadata: outboundRequestLog.metadata,
        createdAt: outboundRequestLog.createdAt,
        actorName: employees.fullName,
        actorEmail: users.email,
      })
      .from(outboundRequestLog)
      .leftJoin(users, eq(outboundRequestLog.actorUserId, users.id))
      .leftJoin(employees, eq(users.employeeId, employees.id));

    if (conditions.length > 0) {
      return query
        .where(and(...conditions))
        .orderBy(desc(outboundRequestLog.createdAt))
        .limit(limit);
    }

    return query.orderBy(desc(outboundRequestLog.createdAt)).limit(limit);
  }

  private async insert(
    input: OutboundAuditBase & { status: OutboundAuditStatus; errorMessage: string | null },
  ) {
    try {
      await this.db.insert(outboundRequestLog).values({
        provider: input.provider,
        operation: input.operation,
        actorUserId: input.actorUserId ?? null,
        modelId: input.modelId ?? null,
        status: input.status,
        latencyMs: Math.max(0, Math.round(input.latencyMs)),
        inputTokens: input.inputTokens ?? null,
        outputTokens: input.outputTokens ?? null,
        costCents: input.costCents ?? null,
        httpStatus: input.httpStatus ?? null,
        errorMessage: input.errorMessage,
        metadata: input.metadata ?? null,
      });
    } catch (err) {
      this.logger.warn(
        { err, provider: input.provider, operation: input.operation },
        'failed to write outbound audit log',
      );
    }
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message.slice(0, 1000);
  if (typeof error === 'string') return error.slice(0, 1000);
  return 'unknown outbound request error';
}
