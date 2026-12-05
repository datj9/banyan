import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PermissionsService } from '@/permissions/permissions.service';
import { CreateClaimDto, CreateLeaveDto, CreateTravelDto } from '@/hr/dto';
import { LeaveCreateService } from '@/hr/leave-create.service';
import { ReimbursementCreateService } from '@/hr/reimbursement-create.service';
import { TravelCreateService } from '@/hr/travel-create.service';
import type { AuthedRequest } from '@/common/effective-roles';
import {
  ACTION_ROUTE_KEYS,
  ACTION_SUCCESS_ROUTES,
  type AgentActionKind,
  type ExecuteAgentActionDto,
  type ExecuteAgentActionResponse,
} from '@/feature-guide/agent-actions';

const ALLOWED_FIELDS: Record<AgentActionKind, readonly string[]> = {
  create_leave: ['leaveType', 'startDate', 'endDate', 'dayPortion', 'startDayPortion', 'endDayPortion', 'reason'],
  create_reimbursement: [
    'category',
    'currency',
    'payoutCurrency',
    'amountIdr',
    'merchant',
    'description',
    'costCenterId',
    'vendor',
    'claimDate',
  ],
  create_travel: [
    'destination',
    'isInternational',
    'startDate',
    'endDate',
    'kmEstimate',
    'currency',
    'payoutCurrency',
    'originalAmount',
    'purpose',
    'breakdownItems',
  ],
};

/**
 * How long a completed action stays in the dedupe cache. A user clicking Submit
 * twice, a retry after a flaky response, or a replayed request inside this
 * window returns the original result instead of creating a second request.
 */
const DEDUPE_TTL_MS = 5 * 60 * 1000;

interface DedupeEntry {
  response: ExecuteAgentActionResponse;
  expiresAt: number;
}

@Injectable()
export class FeatureGuideActionsService {
  /**
   * In-process dedupe of completed actions, keyed by user + clientActionId.
   * This guards the common cases (double-click, client retry) on a single
   * instance. It is intentionally not a cross-instance guarantee — the durable
   * protections are the per-request authz, field allowlist, and DTO validation
   * below, plus the create services' own overlap/conflict checks.
   */
  private readonly recentActions = new Map<string, DedupeEntry>();

  constructor(
    private readonly permissions: PermissionsService,
    private readonly leaveCreate: LeaveCreateService,
    private readonly reimbursementCreate: ReimbursementCreateService,
    private readonly travelCreate: TravelCreateService,
  ) {}

  async execute(
    req: AuthedRequest,
    dto: ExecuteAgentActionDto,
  ): Promise<ExecuteAgentActionResponse> {
    this.assertRouteAllowed(req, dto.kind);

    const dedupeKey = `${req.user.id}:${dto.clientActionId}`;
    const cached = this.getCachedResponse(dedupeKey);
    if (cached) return cached;

    const fields = this.sanitizeFields(dto.kind, dto.fields);
    const response = await this.runAction(req, dto.kind, fields);

    this.recentActions.set(dedupeKey, { response, expiresAt: Date.now() + DEDUPE_TTL_MS });
    return response;
  }

  private async runAction(
    req: AuthedRequest,
    kind: AgentActionKind,
    fields: Record<string, unknown>,
  ): Promise<ExecuteAgentActionResponse> {
    if (kind === 'create_leave') {
      const createDto = await this.validateDto(CreateLeaveDto, fields);
      const result = await this.leaveCreate.create(req, createDto);
      return this.response(kind, result.request?.id, result.request?.status);
    }

    if (kind === 'create_reimbursement') {
      const createDto = await this.validateDto(CreateClaimDto, fields);
      const result = await this.reimbursementCreate.create(req, createDto);
      return this.response(kind, result.claim?.id, result.claim?.status);
    }

    const createDto = await this.validateDto(CreateTravelDto, fields);
    const result = await this.travelCreate.create(req, createDto);
    return this.response(kind, result.trip?.id, result.trip?.status);
  }

  private getCachedResponse(dedupeKey: string): ExecuteAgentActionResponse | null {
    const entry = this.recentActions.get(dedupeKey);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.recentActions.delete(dedupeKey);
      return null;
    }
    return entry.response;
  }

  private assertRouteAllowed(req: AuthedRequest, kind: AgentActionKind): void {
    const requiredRoute = ACTION_ROUTE_KEYS[kind];
    const roles = [req.user.role, ...(req.user.extraRoles ?? [])];
    const allowed = roles.some((role) => this.permissions.getRoutesForRole(role).has(requiredRoute));
    if (!allowed) throw new ForbiddenException(`missing permission for ${requiredRoute}`);
  }

  private sanitizeFields(kind: AgentActionKind, fields: Record<string, unknown>): Record<string, unknown> {
    const allowed = new Set(ALLOWED_FIELDS[kind]);
    const unsupported = Object.keys(fields).filter((field) => !allowed.has(field));
    if (unsupported.length > 0) {
      throw new BadRequestException(`unsupported field(s): ${unsupported.join(', ')}`);
    }
    return { ...fields };
  }

  private async validateDto<T extends object>(
    cls: new () => T,
    fields: Record<string, unknown>,
  ): Promise<T> {
    const dto = plainToInstance(cls, fields, { enableImplicitConversion: true });
    const errors = await validate(dto, {
      whitelist: true,
      forbidNonWhitelisted: true,
      forbidUnknownValues: true,
    });
    if (errors.length > 0) {
      throw new BadRequestException({
        message: 'invalid action fields',
        errors: errors.map((error) => ({
          property: error.property,
          constraints: error.constraints,
        })),
      });
    }
    return dto;
  }

  private response(
    kind: AgentActionKind,
    entityId: string | undefined,
    status: string | undefined,
  ): ExecuteAgentActionResponse {
    if (!entityId) throw new BadRequestException('action did not create an entity');
    return {
      ok: true,
      kind,
      entityId,
      status: status ?? 'pending',
      message: this.message(kind),
      route: ACTION_SUCCESS_ROUTES[kind],
    };
  }

  private message(kind: AgentActionKind): string {
    if (kind === 'create_leave') return 'Leave request submitted.';
    if (kind === 'create_reimbursement') return 'Reimbursement claim submitted.';
    return 'Travel request submitted.';
  }
}
