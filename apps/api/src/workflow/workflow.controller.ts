import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  Post,
  Param,
  Body,
  Req,
  UseGuards,
  Inject,
  NotFoundException,
  Query,
} from '@nestjs/common';
import type { Request } from 'express';
import { ApiTags, ApiBearerAuth, ApiProperty } from '@nestjs/swagger';
import { IsString, IsOptional, IsIn, MaxLength } from 'class-validator';
import { and, asc, count, desc, eq, inArray, sql } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import {
  workflowInstances,
  workflowSteps,
  workflowDecisions,
  workflowTemplates,
  reimbursementClaims,
  leaveRequests,
  businessTravelRequests,
  travelBreakdownItems,
  employees,
  users,
} from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles, type AppRole } from '@/hr/roles.decorator';
import { WorkflowService } from '@/workflow/workflow.service';
import {
  canViewRequestAsApprover,
  canViewRequestAsApproverOrFinance,
  type WorkflowReference,
} from '@/common/approver-scope';

export class DecisionDto {
  @ApiProperty({ enum: ['approved', 'rejected', 'change_requested'] })
  @IsIn(['approved', 'rejected', 'change_requested'])
  decision!: 'approved' | 'rejected' | 'change_requested';
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;
}

interface AuthedRequest extends Request {
  user: { id: string; email: string; role: AppRole; extraRoles?: AppRole[] };
}

type WorkflowDisplayRow = Pick<
  typeof workflowInstances.$inferSelect,
  'id' | 'requestType' | 'subjectId' | 'templateId' | 'currentStepOrder' | 'createdAt'
>;

type DecisionFilter = 'approved' | 'rejected' | 'change_requested';
const DECISION_FILTERS: DecisionFilter[] = ['approved', 'rejected', 'change_requested'];
const REQUEST_TYPE_FILTERS = ['leave', 'reimbursement', 'travel'] as const;

@ApiTags('workflow')
@ApiBearerAuth()
@Controller('workflow')
@UseGuards(JwtAuthGuard, RolesGuard)
export class WorkflowController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly wf: WorkflowService,
  ) {}

  @Get('pending')
  @Roles('hr', 'manager', 'director', 'system_admin')
  async pending(@Req() req: AuthedRequest) {
    const items = await this.wf.pendingForUser(req.user.id);
    const enriched = await Promise.all(
      items.map(async (i) => {
        let subjectLabel = i.subjectId.slice(0, 8);
        let subjectAmount: number | null = null;
        let subjectCurrency: string | null = null;
        let homeAmount: number | null = null;
        let homeCurrency: string | null = null;
        let submitterName: string | null = null;
        if (i.requestType === 'reimbursement') {
          const [c] = await this.db
            .select()
            .from(reimbursementClaims)
            .where(eq(reimbursementClaims.id, i.subjectId))
            .limit(1);
          if (c) {
            subjectLabel = c.description ?? c.category;
            // workflowAmount is the IDR-normalized amount for consistent
            // routing and display — always in IDR regardless of employee country.
            subjectAmount = c.workflowAmount ? Number(c.workflowAmount) : null;
            subjectCurrency = c.workflowCurrency ?? 'IDR';
            // Show the original submitted amount/currency for reference.
            homeAmount = Number(c.amountIdr);
            homeCurrency = c.currency;
            const [e] = await this.db
              .select()
              .from(employees)
              .where(eq(employees.id, c.employeeId))
              .limit(1);
            submitterName = e?.fullName ?? null;
          }
        } else if (i.requestType === 'leave') {
          const [l] = await this.db
            .select()
            .from(leaveRequests)
            .where(eq(leaveRequests.id, i.subjectId))
            .limit(1);
          if (l) {
            subjectLabel = l.leaveType;
            const [e] = await this.db
              .select()
              .from(employees)
              .where(eq(employees.id, l.employeeId))
              .limit(1);
            submitterName = e?.fullName ?? null;
          }
        } else if (i.requestType === 'travel') {
          const [t] = await this.db
            .select()
            .from(businessTravelRequests)
            .where(eq(businessTravelRequests.id, i.subjectId))
            .limit(1);
          if (t) {
            subjectLabel = t.destination;
            subjectCurrency = t.currency;
            // Sum all breakdown items to show approvers the total trip cost.
            const breakdownRows = await this.db
              .select({
                amount: travelBreakdownItems.amount,
                currency: travelBreakdownItems.currency,
              })
              .from(travelBreakdownItems)
              .where(eq(travelBreakdownItems.tripId, i.subjectId));
            if (breakdownRows.length > 0) {
              const total = breakdownRows.reduce((sum, item) => sum + Number(item.amount), 0);
              subjectAmount = total;
            } else {
              subjectAmount = t.payoutAmount ? Number(t.payoutAmount) : null;
            }
            const [e] = await this.db
              .select()
              .from(employees)
              .where(eq(employees.id, t.employeeId))
              .limit(1);
            submitterName = e?.fullName ?? null;
          }
        }
        return {
          ...i,
          subjectLabel,
          subjectAmount,
          subjectCurrency,
          homeAmount,
          homeCurrency,
          submitterName,
        };
      }),
    );
    return { pending: enriched };
  }

  @Get('admin/pending')
  @Roles('system_admin', 'hr')
  async adminPending(
    @Query('type') type: string,
    @Query('page') pageStr: string,
    @Query('pageSize') pageSizeStr: string,
  ) {
    // Validate type parameter
    const validTypes = ['leave', 'reimbursement', 'travel'];
    if (!type || !validTypes.includes(type)) {
      throw new BadRequestException(`type must be one of: ${validTypes.join(', ')}`);
    }

    // Parse pagination params
    const page = pageStr ? Math.max(1, parseInt(pageStr, 10) || 1) : 1;
    const pageSize = pageSizeStr ? Math.min(50, Math.max(1, parseInt(pageSizeStr, 10) || 10)) : 10;
    const offset = (page - 1) * pageSize;

    // Count total matching rows
    const [countResult] = await this.db
      .select({ count: count() })
      .from(workflowInstances)
      .where(and(eq(workflowInstances.requestType, type), eq(workflowInstances.status, 'pending')));
    const total = Number(countResult?.count ?? 0);

    // Query pending instances for this type
    const items = await this.db
      .select()
      .from(workflowInstances)
      .where(and(eq(workflowInstances.requestType, type), eq(workflowInstances.status, 'pending')))
      .orderBy(desc(workflowInstances.createdAt))
      .limit(pageSize)
      .offset(offset);

    const enriched = await Promise.all(items.map((i) => this.enrichPendingRow(i)));

    return {
      pending: enriched,
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.ceil(total / pageSize),
      },
    };
  }

  @Get('my-decisions')
  @Roles('hr', 'manager', 'director', 'system_admin')
  async myDecisions(
    @Req() req: AuthedRequest,
    @Query('type') type?: string,
    @Query('decision') decision?: string,
    @Query('page') pageStr?: string,
    @Query('pageSize') pageSizeStr?: string,
  ) {
    if (type && !REQUEST_TYPE_FILTERS.includes(type as (typeof REQUEST_TYPE_FILTERS)[number])) {
      throw new BadRequestException(`type must be one of: ${REQUEST_TYPE_FILTERS.join(', ')}`);
    }
    if (decision && !DECISION_FILTERS.includes(decision as DecisionFilter)) {
      throw new BadRequestException(`decision must be one of: ${DECISION_FILTERS.join(', ')}`);
    }

    const page = pageStr ? Math.max(1, parseInt(pageStr, 10) || 1) : 1;
    const pageSize = pageSizeStr ? Math.min(50, Math.max(1, parseInt(pageSizeStr, 10) || 10)) : 10;
    const offset = (page - 1) * pageSize;
    const decisionValues = decision ? [decision] : DECISION_FILTERS;
    const conditions = [
      eq(workflowDecisions.resolvedApproverUserId, req.user.id),
      inArray(workflowDecisions.decision, decisionValues),
    ];
    if (type) {
      conditions.push(eq(workflowInstances.requestType, type));
    }

    const where = and(...conditions);
    const [countResult] = await this.db
      .select({ count: count() })
      .from(workflowDecisions)
      .innerJoin(workflowInstances, eq(workflowDecisions.instanceId, workflowInstances.id))
      .where(where);
    const total = Number(countResult?.count ?? 0);

    const rows = await this.db
      .select({
        decisionId: workflowDecisions.id,
        stepOrder: workflowDecisions.stepOrder,
        decision: workflowDecisions.decision,
        comment: workflowDecisions.comment,
        decidedAt: workflowDecisions.decidedAt,
        workflowStatus: workflowInstances.status,
        id: workflowInstances.id,
        requestType: workflowInstances.requestType,
        subjectId: workflowInstances.subjectId,
        templateId: workflowInstances.templateId,
        currentStepOrder: workflowInstances.currentStepOrder,
        createdAt: workflowInstances.createdAt,
      })
      .from(workflowDecisions)
      .innerJoin(workflowInstances, eq(workflowDecisions.instanceId, workflowInstances.id))
      .where(where)
      .orderBy(desc(workflowDecisions.decidedAt))
      .limit(pageSize)
      .offset(offset);

    const enriched = await Promise.all(
      rows.map(async (row) => {
        const display = await this.enrichWorkflowRow(row);
        return {
          ...display,
          decisionId: row.decisionId,
          stepOrder: row.stepOrder,
          decision: row.decision,
          comment: row.comment,
          decidedAt: row.decidedAt,
          workflowStatus: row.workflowStatus,
        };
      }),
    );

    return {
      decisions: enriched,
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.ceil(total / pageSize),
      },
    };
  }

  /**
   * Helper to enrich a workflow instance with display data (label, amount, currency, submitter name).
   */
  private async enrichPendingRow(i: typeof workflowInstances.$inferSelect) {
    return this.enrichWorkflowRow(i);
  }

  private async enrichWorkflowRow(i: WorkflowDisplayRow): Promise<{
    id: string;
    requestType: string;
    subjectId: string;
    templateId: string;
    currentStepOrder: number;
    createdAt: Date;
    subjectLabel: string;
    subjectAmount: number | null;
    subjectCurrency: string | null;
    homeAmount: number | null;
    homeCurrency: string | null;
    submitterName: string | null;
  }> {
    let subjectLabel = i.subjectId.slice(0, 8);
    let subjectAmount: number | null = null;
    let subjectCurrency: string | null = null;
    let homeAmount: number | null = null;
    let homeCurrency: string | null = null;
    let submitterName: string | null = null;

    if (i.requestType === 'reimbursement') {
      const [c] = await this.db
        .select()
        .from(reimbursementClaims)
        .where(eq(reimbursementClaims.id, i.subjectId))
        .limit(1);
      if (c) {
        subjectLabel = c.description ?? c.category;
        subjectAmount = c.workflowAmount ? Number(c.workflowAmount) : null;
        subjectCurrency = c.workflowCurrency ?? 'IDR';
        homeAmount = Number(c.amountIdr);
        homeCurrency = c.currency;
        const [e] = await this.db
          .select()
          .from(employees)
          .where(eq(employees.id, c.employeeId))
          .limit(1);
        submitterName = e?.fullName ?? null;
      }
    } else if (i.requestType === 'leave') {
      const [l] = await this.db
        .select()
        .from(leaveRequests)
        .where(eq(leaveRequests.id, i.subjectId))
        .limit(1);
      if (l) {
        subjectLabel = l.leaveType;
        const [e] = await this.db
          .select()
          .from(employees)
          .where(eq(employees.id, l.employeeId))
          .limit(1);
        submitterName = e?.fullName ?? null;
      }
    } else if (i.requestType === 'travel') {
      const [t] = await this.db
        .select()
        .from(businessTravelRequests)
        .where(eq(businessTravelRequests.id, i.subjectId))
        .limit(1);
      if (t) {
        subjectLabel = t.destination;
        subjectCurrency = t.currency;
        const breakdownRows = await this.db
          .select({
            amount: travelBreakdownItems.amount,
            currency: travelBreakdownItems.currency,
          })
          .from(travelBreakdownItems)
          .where(eq(travelBreakdownItems.tripId, i.subjectId));
        if (breakdownRows.length > 0) {
          const total = breakdownRows.reduce((sum, item) => sum + Number(item.amount), 0);
          subjectAmount = total;
        } else {
          subjectAmount = t.payoutAmount ? Number(t.payoutAmount) : null;
        }
        const [e] = await this.db
          .select()
          .from(employees)
          .where(eq(employees.id, t.employeeId))
          .limit(1);
        submitterName = e?.fullName ?? null;
      }
    }

    return {
      ...i,
      subjectLabel,
      subjectAmount,
      subjectCurrency,
      homeAmount,
      homeCurrency,
      submitterName,
    };
  }

  /**
   * Look up the workflow instance for a given subject (claim/leave/travel id).
   * Used by the request detail screens so submitters can see approval progress
   * without having to know the instance id. Returns the most-recent instance
   * for that subject (cancellations create a new instance on resubmit).
   *
   * Access: the submitter (owner of the underlying request), the currently
   * assigned approver, or any admin/approver role.
   *
   * Must be declared before @Get(':id') so NestJS doesn't match "by-subject"
   * as a wildcard :id parameter.
   */
  @Get('by-subject/:requestType/:subjectId')
  async bySubject(
    @Req() req: AuthedRequest,
    @Param('requestType') requestType: string,
    @Param('subjectId') subjectId: string,
  ) {
    const [inst] = await this.db
      .select()
      .from(workflowInstances)
      .where(
        and(
          eq(workflowInstances.requestType, requestType),
          eq(workflowInstances.subjectId, subjectId),
        ),
      )
      .orderBy(desc(workflowInstances.createdAt))
      .limit(1);
    if (!inst) throw new NotFoundException('No workflow instance for that subject');

    await this.assertSubjectViewAllowed(req, requestType, subjectId, {
      requestType,
      subjectId,
    });

    return this.loadDetail(inst.id);
  }

  @Get(':id')
  async detail(@Req() req: AuthedRequest, @Param('id') id: string) {
    const [inst] = await this.db
      .select()
      .from(workflowInstances)
      .where(eq(workflowInstances.id, id))
      .limit(1);
    if (!inst) throw new NotFoundException();

    // Authorize against the exact instance the caller requested, not the latest
    // for the subject — a later cancel-and-resubmit would otherwise change who
    // can read an older instance.
    await this.assertSubjectViewAllowed(req, inst.requestType, inst.subjectId, {
      instanceId: inst.id,
    });

    return this.loadDetail(id);
  }

  /**
   * Object-scoped view gate for workflow detail. Resolves the subject's owner
   * and delegates to canViewRequestAsApprover (leave) or the OrFinance variant
   * (reimbursement/travel). Replaces blanket APPROVER_ROLES bypass — pentest
   * 2026-05-28 IDOR finding.
   */
  private async assertSubjectViewAllowed(
    req: AuthedRequest,
    requestType: string,
    subjectId: string,
    workflowReference: WorkflowReference,
  ): Promise<void> {
    const targetEmployeeId = await this.resolveSubjectOwnerEmployeeId(requestType, subjectId);
    if (!targetEmployeeId) throw new NotFoundException();

    const [callerEmployee] = await this.db
      .select({ id: employees.id })
      .from(employees)
      .where(sql`lower(${employees.email}) = lower(${req.user.email})`)
      .limit(1);
    const callerEmployeeId = callerEmployee?.id ?? null;
    const callerRoles = [req.user.role, ...(req.user.extraRoles ?? [])];

    const predicate =
      requestType === 'leave' ? canViewRequestAsApprover : canViewRequestAsApproverOrFinance;

    const allowed = await predicate(this.db, {
      callerEmployeeId,
      callerUserId: req.user.id,
      callerRoles,
      targetEmployeeId,
      workflowReference,
    });
    if (!allowed) throw new ForbiddenException();
  }

  private async resolveSubjectOwnerEmployeeId(
    requestType: string,
    subjectId: string,
  ): Promise<string | null> {
    if (requestType === 'reimbursement') {
      const [row] = await this.db
        .select({ employeeId: reimbursementClaims.employeeId })
        .from(reimbursementClaims)
        .where(eq(reimbursementClaims.id, subjectId))
        .limit(1);
      return row?.employeeId ?? null;
    }
    if (requestType === 'leave') {
      const [row] = await this.db
        .select({ employeeId: leaveRequests.employeeId })
        .from(leaveRequests)
        .where(eq(leaveRequests.id, subjectId))
        .limit(1);
      return row?.employeeId ?? null;
    }
    if (requestType === 'travel') {
      const [row] = await this.db
        .select({ employeeId: businessTravelRequests.employeeId })
        .from(businessTravelRequests)
        .where(eq(businessTravelRequests.id, subjectId))
        .limit(1);
      return row?.employeeId ?? null;
    }
    return null;
  }

  private async loadDetail(id: string) {
    const [inst] = await this.db
      .select()
      .from(workflowInstances)
      .where(eq(workflowInstances.id, id))
      .limit(1);
    if (!inst) return { instance: null };
    const steps = await this.db
      .select()
      .from(workflowSteps)
      .where(eq(workflowSteps.templateId, inst.templateId))
      .orderBy(asc(workflowSteps.stepOrder));
    const decisions = await this.db
      .select()
      .from(workflowDecisions)
      .where(eq(workflowDecisions.instanceId, id))
      .orderBy(asc(workflowDecisions.decidedAt));
    const [template] = await this.db
      .select()
      .from(workflowTemplates)
      .where(eq(workflowTemplates.id, inst.templateId))
      .limit(1);

    // Resolve display names for the current approver, every decided approver,
    // and every step that names a specific user — so the UI can render
    // "Specific user: Alice" or "Approved by Alice" without extra round-trips.
    const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const approverUserIds = new Set<string>();
    if (inst.currentApproverUserId) approverUserIds.add(inst.currentApproverUserId);
    for (const d of decisions) approverUserIds.add(d.resolvedApproverUserId);
    for (const s of steps) {
      if (s.approverType === 'specific_user' && s.approverValue && UUID_RX.test(s.approverValue)) {
        approverUserIds.add(s.approverValue);
      }
    }

    const approverProfiles: Record<string, { email: string; fullName: string | null }> = {};
    if (approverUserIds.size > 0) {
      const ids = Array.from(approverUserIds);
      const userRows = await this.db
        .select({ id: users.id, email: users.email })
        .from(users)
        .where(inArray(users.id, ids));
      const empRows = await this.db
        .select({ email: employees.email, fullName: employees.fullName })
        .from(employees)
        .where(
          inArray(
            employees.email,
            userRows.map((u) => u.email),
          ),
        );
      const nameByEmail = new Map(empRows.map((e) => [e.email, e.fullName]));
      for (const u of userRows) {
        approverProfiles[u.id] = { email: u.email, fullName: nameByEmail.get(u.email) ?? null };
      }
    }

    return { instance: inst, template, steps, decisions, approverProfiles };
  }

  @Post(':id/decide')
  @Roles('hr', 'manager', 'director', 'system_admin')
  async decide(@Req() req: AuthedRequest, @Param('id') id: string, @Body() dto: DecisionDto) {
    if (dto.decision === 'change_requested' && !dto.comment?.trim()) {
      throw new BadRequestException('comment is required when requesting changes');
    }
    return this.wf.decide({
      instanceId: id,
      byUserId: req.user.id,
      decision: dto.decision,
      comment: dto.comment,
    });
  }
}
