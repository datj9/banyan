import {
  Injectable,
  Inject,
  Logger,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  Optional,
} from '@nestjs/common';
import { and, asc, desc, eq, gte, isNotNull, isNull, lte, or } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import {
  workflowTemplates,
  workflowSteps,
  workflowInstances,
  workflowDecisions,
  employees,
  users,
  jobGrades,
  reimbursementClaims,
  businessTravelRequests,
} from '@/db/schema';
import { computeSlaDueAt, pickApprover } from '@/workflow/workflow.helpers';
import { GoogleCalendarSyncService } from '@/google-calendar/google-calendar-sync.service';

import {
  syncWorkflowSubjectStatus,
  type CalendarSyncPayload,
} from '@/workflow/workflow-subject-adapters';

import type { RequestType, AppRole } from '@hr/shared';
export type { RequestType, AppRole };

/**
 * Returns true when the actor may cancel a pending request.
 * Owners (employee record matches submitter) always can; HR and system_admin
 * always can; everyone else is denied. Pure: testable without a database.
 */
export function canCancelRequest(
  byUserRole: AppRole,
  byEmployeeId: string | null,
  submittedByEmployeeId: string,
): boolean {
  if (byEmployeeId !== null && byEmployeeId === submittedByEmployeeId) return true;
  return byUserRole === 'hr' || byUserRole === 'system_admin';
}

interface StepRow {
  id: string;
  templateId: string;
  stepOrder: number;
  name: string;
  approverType: string;
  approverValue: string | null;
  slaHours: number | null;
}

@Injectable()
export class WorkflowService {
  private readonly log = new Logger(WorkflowService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    @Optional() private readonly calendarSync: GoogleCalendarSyncService,
  ) {}

  async startInstance(params: {
    requestType: RequestType;
    subjectId: string;
    submittedByEmployeeId: string;
    context: Record<string, unknown>;
  }): Promise<{ instanceId: string | null }> {
    // Inject the submitting employee's country into the matching context so
    // country-based template conditions are resolved correctly.
    const [emp] = await this.db
      .select({ countryCode: employees.countryCode })
      .from(employees)
      .where(eq(employees.id, params.submittedByEmployeeId))
      .limit(1);
    const effectiveContext: Record<string, unknown> = {
      ...params.context,
      countryCode: emp?.countryCode ?? 'ID',
    };

    const templates = await this.db
      .select()
      .from(workflowTemplates)
      .where(
        and(
          eq(workflowTemplates.requestType, params.requestType),
          eq(workflowTemplates.active, true),
        ),
      )
      .orderBy(desc(workflowTemplates.priority));

    const match = templates.find((t) => matchesConditions(t.conditions, effectiveContext));
    if (!match) return { instanceId: null };

    const steps = await this.db
      .select()
      .from(workflowSteps)
      .where(eq(workflowSteps.templateId, match.id))
      .orderBy(asc(workflowSteps.stepOrder));
    if (steps.length === 0) return { instanceId: null };

    const firstStep = steps[0]!;
    const resolution = await this.resolveWithFallback(
      firstStep,
      params.submittedByEmployeeId,
      match.fallbackApproverUserId,
    );
    const slaDueAt = computeSlaDueAt(new Date(), firstStep.slaHours);

    if (resolution.unassigned) {
      this.log.warn(
        `[workflow] new ${params.requestType} instance has no approver — template=${match.id} step=${firstStep.stepOrder} subject=${params.subjectId}`,
      );
    }

    const [instance] = await this.db
      .insert(workflowInstances)
      .values({
        templateId: match.id,
        requestType: params.requestType,
        subjectId: params.subjectId,
        submittedByEmployeeId: params.submittedByEmployeeId,
        currentStepOrder: firstStep.stepOrder,
        currentApproverUserId: resolution.userId,
        unassigned: resolution.unassigned,
        slaDueAt,
        status: 'pending',
      })
      .returning();
    if (!instance) throw new Error('workflow instance create failed');

    return { instanceId: instance.id };
  }

  async resolveWithFallback(
    step: StepRow,
    submittedByEmployeeId: string,
    templateFallbackUserId: string | null,
  ) {
    const primary = await this.resolveApprover(step, submittedByEmployeeId);
    const globalFallback = primary || templateFallbackUserId ? null : await this.firstSystemAdmin();
    return pickApprover(primary, templateFallbackUserId, globalFallback);
  }

  async resolveApprover(step: StepRow, submittedByEmployeeId: string): Promise<string | null> {
    switch (step.approverType) {
      case 'direct_manager': {
        const [emp] = await this.db
          .select()
          .from(employees)
          .where(eq(employees.id, submittedByEmployeeId))
          .limit(1);
        if (!emp?.managerId) return null;
        const [mgr] = await this.db
          .select()
          .from(employees)
          .where(eq(employees.id, emp.managerId))
          .limit(1);
        if (!mgr) return null;
        return this.userIdForEmployeeEmail(mgr.email);
      }
      case 'manager_of_manager': {
        const [emp] = await this.db
          .select()
          .from(employees)
          .where(eq(employees.id, submittedByEmployeeId))
          .limit(1);
        if (!emp?.managerId) return null;
        const [mgr] = await this.db
          .select()
          .from(employees)
          .where(eq(employees.id, emp.managerId))
          .limit(1);
        if (!mgr?.managerId) return null;
        const [mgr2] = await this.db
          .select()
          .from(employees)
          .where(eq(employees.id, mgr.managerId))
          .limit(1);
        if (!mgr2) return null;
        return this.userIdForEmployeeEmail(mgr2.email);
      }
      case 'specific_user':
        return step.approverValue ?? null;
      case 'role': {
        if (!step.approverValue) return null;
        const [user] = await this.db
          .select()
          .from(users)
          .where(eq(users.role, step.approverValue as AppRole))
          .limit(1);
        return user?.id ?? null;
      }
      case 'job_grade_at_least': {
        // Pick the lowest-ranked active employee whose grade.sortOrder >= the
        // step's target sortOrder, who has an active user account. Ties
        // broken by employee id for determinism.
        if (!step.approverValue) return null;
        const [target] = await this.db
          .select()
          .from(jobGrades)
          .where(eq(jobGrades.code, step.approverValue))
          .limit(1);
        if (!target) return null;
        const rows = await this.db
          .select({ userId: users.id })
          .from(employees)
          .innerJoin(jobGrades, eq(jobGrades.code, employees.jobGrade))
          .innerJoin(users, eq(users.email, employees.email))
          .where(
            and(
              eq(employees.active, true),
              eq(jobGrades.active, true),
              gte(jobGrades.sortOrder, target.sortOrder),
            ),
          )
          .orderBy(asc(jobGrades.sortOrder), asc(employees.id))
          .limit(1);
        return rows[0]?.userId ?? null;
      }
      default:
        return null;
    }
  }

  private async firstSystemAdmin(): Promise<string | null> {
    const [u] = await this.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.role, 'system_admin'))
      .orderBy(asc(users.createdAt))
      .limit(1);
    return u?.id ?? null;
  }

  private async userIdForEmployeeEmail(email: string): Promise<string | null> {
    const [u] = await this.db.select().from(users).where(eq(users.email, email)).limit(1);
    return u?.id ?? null;
  }

  async unassignedInstances() {
    return this.db
      .select()
      .from(workflowInstances)
      .where(
        and(
          eq(workflowInstances.status, 'pending'),
          or(
            eq(workflowInstances.unassigned, true),
            isNull(workflowInstances.currentApproverUserId),
          ),
        ),
      )
      .orderBy(desc(workflowInstances.createdAt));
  }

  async escalatedInstances() {
    return this.db
      .select()
      .from(workflowInstances)
      .where(and(eq(workflowInstances.status, 'pending'), isNotNull(workflowInstances.escalatedAt)))
      .orderBy(desc(workflowInstances.escalatedAt));
  }

  async reassignApprover(instanceId: string, newApproverUserId: string) {
    const [updated] = await this.db
      .update(workflowInstances)
      .set({ currentApproverUserId: newApproverUserId, unassigned: false })
      .where(and(eq(workflowInstances.id, instanceId), eq(workflowInstances.status, 'pending')))
      .returning();
    if (!updated) throw new NotFoundException();
    return { instance: updated };
  }

  /**
   * SLA scan. For each pending instance past slaDueAt and not yet escalated,
   * reassigns to template fallback or first system_admin and stamps
   * escalatedAt + reason. Idempotent (escalatedAt set → won't pick again).
   */
  async escalateOverdue(now: Date = new Date()) {
    const overdue = await this.db
      .select({
        id: workflowInstances.id,
        templateId: workflowInstances.templateId,
        requestType: workflowInstances.requestType,
        subjectId: workflowInstances.subjectId,
      })
      .from(workflowInstances)
      .where(
        and(
          eq(workflowInstances.status, 'pending'),
          isNull(workflowInstances.escalatedAt),
          isNotNull(workflowInstances.slaDueAt),
          lte(workflowInstances.slaDueAt, now),
        ),
      );

    if (overdue.length === 0) return { scanned: 0, escalated: 0 };

    const sysAdmin = await this.firstSystemAdmin();
    let escalated = 0;
    for (const row of overdue) {
      const [tpl] = await this.db
        .select({ fallback: workflowTemplates.fallbackApproverUserId })
        .from(workflowTemplates)
        .where(eq(workflowTemplates.id, row.templateId))
        .limit(1);
      const next = tpl?.fallback ?? sysAdmin ?? null;
      await this.db
        .update(workflowInstances)
        .set({
          currentApproverUserId: next,
          unassigned: next === null,
          escalatedAt: now,
          escalationReason: 'sla_exceeded',
        })
        .where(eq(workflowInstances.id, row.id));
      escalated += 1;
      this.log.warn(
        `[workflow] sla escalated ${row.requestType}/${row.subjectId} (instance ${row.id}) → ${next ?? 'unassigned'}`,
      );
    }
    return { scanned: overdue.length, escalated };
  }

  async pendingForUser(userId: string) {
    return this.db
      .select({
        id: workflowInstances.id,
        requestType: workflowInstances.requestType,
        subjectId: workflowInstances.subjectId,
        templateId: workflowInstances.templateId,
        currentStepOrder: workflowInstances.currentStepOrder,
        slaDueAt: workflowInstances.slaDueAt,
        escalatedAt: workflowInstances.escalatedAt,
        createdAt: workflowInstances.createdAt,
      })
      .from(workflowInstances)
      .where(
        and(
          eq(workflowInstances.status, 'pending'),
          eq(workflowInstances.currentApproverUserId, userId),
        ),
      )
      .orderBy(desc(workflowInstances.createdAt));
  }

  /**
   * Advance a business_travel_requests row to a post-approval settlement stage.
   *
   * Used by TravelExpenseService for the `pending_settlement → settled` path.
   * This bypasses the workflow step engine — settlement is a direct status
   * transition, not a new approver step (per HR-23 design decision).
   * Idempotent: advancing to the same stage twice is a no-op.
   */
  async advanceToStage(params: {
    requestType: 'travel';
    subjectId: string;
    stage: 'pending_settlement' | 'settled';
  }): Promise<void> {
    const [existing] = await this.db
      .select({ status: businessTravelRequests.status })
      .from(businessTravelRequests)
      .where(eq(businessTravelRequests.id, params.subjectId))
      .limit(1);

    if (!existing) return;
    if (existing.status === params.stage) return; // idempotent

    await this.db
      .update(businessTravelRequests)
      .set({ status: params.stage })
      .where(eq(businessTravelRequests.id, params.subjectId));
  }

  async cancelBySubject(params: {
    requestType: RequestType;
    subjectId: string;
    submittedByEmployeeId: string;
    byUserId: string;
    byUserRole: AppRole;
    byEmployeeId: string | null;
    comment?: string;
  }) {
    if (!canCancelRequest(params.byUserRole, params.byEmployeeId, params.submittedByEmployeeId)) {
      throw new ForbiddenException('only the owner or HR can cancel');
    }

    return this.db.transaction(async (tx) => {
      const [inst] = await tx
        .select()
        .from(workflowInstances)
        .where(
          and(
            eq(workflowInstances.requestType, params.requestType),
            eq(workflowInstances.subjectId, params.subjectId),
          ),
        )
        .orderBy(desc(workflowInstances.createdAt))
        .limit(1);

      if (inst) {
        if (inst.status !== 'pending') {
          throw new BadRequestException('only pending requests can be cancelled');
        }
        await tx.insert(workflowDecisions).values({
          instanceId: inst.id,
          stepOrder: inst.currentStepOrder,
          resolvedApproverUserId: params.byUserId,
          decision: 'cancelled',
          comment: params.comment,
        });
        const [updated] = await tx
          .update(workflowInstances)
          .set({ status: 'cancelled', completedAt: new Date(), currentApproverUserId: null })
          .where(eq(workflowInstances.id, inst.id))
          .returning();
        await syncWorkflowSubjectStatus(
          tx as unknown as Db,
          inst.requestType,
          inst.subjectId,
          'cancelled',
          this.log,
        );
        return { instance: updated };
      }

      // No workflow instance (no matching template at submission time) — just flip the subject.
      await syncWorkflowSubjectStatus(
        tx as unknown as Db,
        params.requestType,
        params.subjectId,
        'cancelled',
        this.log,
      );
      return { instance: null };
    });
  }

  async decide(params: {
    instanceId: string;
    byUserId: string;
    decision: 'approved' | 'rejected' | 'change_requested';
    comment?: string;
  }) {
    const transactionResult = await this.db.transaction(async (tx) => {
      const [inst] = await tx
        .select()
        .from(workflowInstances)
        .where(eq(workflowInstances.id, params.instanceId))
        .limit(1);
      if (!inst) throw new NotFoundException();
      if (inst.status !== 'pending') throw new BadRequestException('not pending');
      if (inst.currentApproverUserId !== params.byUserId) {
        throw new ForbiddenException('not your approval');
      }

      await tx.insert(workflowDecisions).values({
        instanceId: inst.id,
        stepOrder: inst.currentStepOrder,
        resolvedApproverUserId: params.byUserId,
        decision: params.decision,
        comment: params.comment,
      });

      if (params.decision === 'rejected') {
        const [updated] = await tx
          .update(workflowInstances)
          .set({ status: 'rejected', completedAt: new Date(), currentApproverUserId: null })
          .where(eq(workflowInstances.id, inst.id))
          .returning();
        await syncWorkflowSubjectStatus(
          tx as unknown as Db,
          inst.requestType,
          inst.subjectId,
          'rejected',
          this.log,
        );
        return { instance: updated!, calendarPayload: null };
      }

      if (params.decision === 'change_requested') {
        // Instance stays pending at the same step — the same approver re-reviews
        // after the employee makes corrections and resubmits.
        await syncWorkflowSubjectStatus(
          tx as unknown as Db,
          inst.requestType,
          inst.subjectId,
          'change_requested',
          this.log,
        );
        const [updated] = await tx
          .select()
          .from(workflowInstances)
          .where(eq(workflowInstances.id, inst.id))
          .limit(1);
        return { instance: updated!, calendarPayload: null };
      }

      const steps = await tx
        .select()
        .from(workflowSteps)
        .where(eq(workflowSteps.templateId, inst.templateId))
        .orderBy(asc(workflowSteps.stepOrder));
      const next = steps.find((s) => s.stepOrder > inst.currentStepOrder);

      if (!next) {
        const [updated] = await tx
          .update(workflowInstances)
          .set({ status: 'approved', completedAt: new Date(), currentApproverUserId: null })
          .where(eq(workflowInstances.id, inst.id))
          .returning();
        const calendarPayload = await syncWorkflowSubjectStatus(
          tx as unknown as Db,
          inst.requestType,
          inst.subjectId,
          'approved',
          this.log,
        );
        return { instance: updated!, calendarPayload };
      }

      const [tpl] = await tx
        .select({ fallback: workflowTemplates.fallbackApproverUserId })
        .from(workflowTemplates)
        .where(eq(workflowTemplates.id, inst.templateId))
        .limit(1);
      const resolution = await this.resolveWithFallback(
        next,
        inst.submittedByEmployeeId,
        tpl?.fallback ?? null,
      );
      const slaDueAt = computeSlaDueAt(new Date(), next.slaHours);
      const [updated] = await tx
        .update(workflowInstances)
        .set({
          currentStepOrder: next.stepOrder,
          currentApproverUserId: resolution.userId,
          unassigned: resolution.unassigned,
          slaDueAt,
          escalatedAt: null,
          escalationReason: null,
        })
        .where(eq(workflowInstances.id, inst.id))
        .returning();
      if (resolution.unassigned) {
        this.log.warn(
          `[workflow] step ${next.stepOrder} of instance ${inst.id} unassigned — admin must reassign`,
        );
      }
      return { instance: updated!, calendarPayload: null };
    });

    // Fire calendar sync after transaction commits, outside the tx scope
    if (transactionResult.calendarPayload) {
      const { leaveRow, employeeRow } = transactionResult.calendarPayload;
      if (employeeRow) {
        this.calendarSync?.onLeaveApproved(leaveRow, employeeRow).catch((err) => {
          this.log.error(
            { err, leaveId: leaveRow.id },
            'calendar sync failed after workflow approval',
          );
        });
      }
    }

    return { instance: transactionResult.instance };
  }

  async resubmit(
    params: { instanceId: string; byEmployeeId: string },
    callerTx?: Db,
  ): Promise<{ instance: typeof workflowInstances.$inferSelect }> {
    const runInTx = async (tx: Db) => {
      const [inst] = await tx
        .select()
        .from(workflowInstances)
        .where(eq(workflowInstances.id, params.instanceId))
        .limit(1);
      if (!inst) throw new NotFoundException('workflow instance not found');
      if (inst.status !== 'pending')
        throw new BadRequestException('workflow instance is not pending');

      // Verify the claim is in change_requested state
      const [claim] = await tx
        .select({ status: reimbursementClaims.status, employeeId: reimbursementClaims.employeeId })
        .from(reimbursementClaims)
        .where(eq(reimbursementClaims.id, inst.subjectId))
        .limit(1);
      if (!claim) throw new NotFoundException('claim not found');
      if (claim.status !== 'change_requested') {
        throw new BadRequestException('only change_requested claims can be resubmitted');
      }
      if (claim.employeeId !== params.byEmployeeId) {
        throw new ForbiddenException('only the claim owner can resubmit');
      }

      // Find the user id for this employee to record the decision
      const [empUser] = await tx
        .select({ id: users.id })
        .from(users)
        .innerJoin(employees, eq(employees.email, users.email))
        .where(eq(employees.id, params.byEmployeeId))
        .limit(1);
      const resolvedUserId = empUser?.id ?? params.byEmployeeId;

      await tx.insert(workflowDecisions).values({
        instanceId: inst.id,
        stepOrder: inst.currentStepOrder,
        resolvedApproverUserId: resolvedUserId,
        decision: 'resubmitted',
      });

      // Re-resolve the current step approver in case it changed
      const steps = await tx
        .select()
        .from(workflowSteps)
        .where(
          and(
            eq(workflowSteps.templateId, inst.templateId),
            eq(workflowSteps.stepOrder, inst.currentStepOrder),
          ),
        )
        .limit(1);
      const currentStep = steps[0];

      const [tpl] = await tx
        .select({ fallback: workflowTemplates.fallbackApproverUserId })
        .from(workflowTemplates)
        .where(eq(workflowTemplates.id, inst.templateId))
        .limit(1);

      let newApproverUserId = inst.currentApproverUserId;
      let newUnassigned = inst.unassigned;
      if (currentStep) {
        const resolution = await this.resolveWithFallback(
          currentStep,
          inst.submittedByEmployeeId,
          tpl?.fallback ?? null,
        );
        newApproverUserId = resolution.userId;
        newUnassigned = resolution.unassigned;
      }

      const slaDueAt = currentStep ? computeSlaDueAt(new Date(), currentStep.slaHours) : null;
      const [updated] = await tx
        .update(workflowInstances)
        .set({ currentApproverUserId: newApproverUserId, unassigned: newUnassigned, slaDueAt })
        .where(eq(workflowInstances.id, inst.id))
        .returning();

      await syncWorkflowSubjectStatus(
        tx as unknown as Db,
        inst.requestType,
        inst.subjectId,
        'pending',
        this.log,
      );
      return { instance: updated! };
    };

    if (callerTx) return runInTx(callerTx);
    return this.db.transaction((tx) => runInTx(tx as unknown as Db));
  }

  async resubmitTravel(params: {
    tripId: string;
    submittedByEmployeeId: string;
  }): Promise<{ instanceId: string | null }> {
    const tripContext = await this.db.transaction(async (tx) => {
      const [trip] = await tx
        .select()
        .from(businessTravelRequests)
        .where(eq(businessTravelRequests.id, params.tripId))
        .limit(1);
      if (!trip) throw new NotFoundException('trip not found');
      if (trip.status !== 'rejected') {
        throw new BadRequestException('only rejected trips can be re-requested');
      }
      if (trip.employeeId !== params.submittedByEmployeeId) {
        throw new ForbiddenException('only the trip owner can re-request');
      }

      await tx
        .update(businessTravelRequests)
        .set({ status: 'pending', submittedAt: new Date() })
        .where(eq(businessTravelRequests.id, trip.id));

      return {
        destination: trip.destination,
        isInternational: trip.isInternational,
        km: trip.kmEstimate ?? 0,
      };
    });

    return this.startInstance({
      requestType: 'travel',
      subjectId: params.tripId,
      submittedByEmployeeId: params.submittedByEmployeeId,
      context: tripContext,
    });
  }
}

export function matchesConditions(raw: string | null, ctx: Record<string, unknown>): boolean {
  if (!raw || raw.trim() === '') return true;
  let cond: Record<string, unknown>;
  try {
    cond = JSON.parse(raw);
  } catch {
    return true;
  }

  // countryCode is checked first as the primary condition — if the template
  // requires a specific country, reject immediately before evaluating any
  // other conditions.
  if ('countryCode_eq' in cond || 'countryCode' in cond) {
    const key = 'countryCode_eq' in cond ? 'countryCode_eq' : 'countryCode';
    const expected = cond[key];
    const actual = ctx['countryCode'];
    if (actual !== expected) return false;
  }

  for (const [k, val] of Object.entries(cond)) {
    if (k === 'countryCode_eq' || k === 'countryCode') continue; // already checked
    if (!evalRule(k, val, ctx)) return false;
  }
  return true;
}

export function evalRule(key: string, val: unknown, ctx: Record<string, unknown>): boolean {
  const m = /^(.+?)_(eq|gt|gte|lt|lte)$/.exec(key);
  if (!m) return ctx[key] === val;
  const [, field, op] = m;
  const a = ctx[field!];
  if (typeof a === 'number' && typeof val === 'number') {
    switch (op) {
      case 'eq':
        return a === val;
      case 'gt':
        return a > val;
      case 'gte':
        return a >= val;
      case 'lt':
        return a < val;
      case 'lte':
        return a <= val;
    }
  }
  return a === val;
}
