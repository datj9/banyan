/**
 * Object-scoped authorization predicates for read access to employee requests
 * (leave, reimbursement, travel, workflow).
 *
 * Replaces the blanket `hasAnyApproverRole(req)` bypass that allowed any user
 * with a manager/director/hr/system_admin role to read any employee's request
 * detail regardless of org-hierarchy or workflow assignment (IDOR finding,
 * pentest 2026-05-28).
 *
 * Short-circuit evaluation order — first matching rule wins:
 *  1. hr or system_admin         → allow
 *  2. (OrFinance variant) finance → allow
 *  3. callerEmployeeId === targetEmployeeId (owner) → allow
 *  4. workflowReference provided AND caller is the current or historical
 *     approver on that instance → allow. The user-id assignment in
 *     `workflow_instances.current_approver_user_id` (or in a past
 *     `workflow_decisions.resolved_approver_user_id`) is itself the
 *     authorization — approvers may be assigned via specific_user / role /
 *     job_grade_at_least, not only manager/director employees.
 *  5. manager/director AND employees.managerId of target === callerEmployeeId
 *     → allow
 *  6. deny
 */

import { and, desc, eq } from 'drizzle-orm';
import type { Db } from '@/db/db.module';
import { employees, workflowInstances, workflowDecisions } from '@/db/schema';
import type { AppRole } from '@/hr/roles.decorator';

/**
 * Identifies which workflow instance the access check should look at.
 *
 * - `{ requestType, subjectId }` — pick the most-recent instance for that
 *   subject. Use for owner-facing routes where the caller knows the
 *   underlying request id but not the workflow id (e.g. /leave/:id).
 * - `{ instanceId }` — check exactly that instance. Use when the route
 *   already has the workflow instance id (e.g. GET /workflow/:id) so a
 *   later cancel-and-resubmit on the same subject does not retroactively
 *   change who could read an older instance.
 */
export type WorkflowReference = { requestType: string; subjectId: string } | { instanceId: string };

export interface ApproverScopeArgs {
  callerEmployeeId: string | null;
  callerUserId: string;
  callerRoles: AppRole[];
  targetEmployeeId: string;
  workflowReference?: WorkflowReference;
}

/** Allow hr and system_admin unconditionally. */
function isAdminRole(roles: AppRole[]): boolean {
  return roles.includes('hr') || roles.includes('system_admin');
}

/** True when caller has a manager-tier role. */
function isManagerTier(roles: AppRole[]): boolean {
  return roles.includes('manager') || roles.includes('director');
}

/** Check org-hierarchy: target employee's managerId must equal callerEmployeeId. */
async function isDirectManager(
  db: Db,
  callerEmployeeId: string,
  targetEmployeeId: string,
): Promise<boolean> {
  const [target] = await db
    .select({ managerId: employees.managerId })
    .from(employees)
    .where(eq(employees.id, targetEmployeeId))
    .limit(1);
  return target?.managerId === callerEmployeeId;
}

/**
 * Check whether callerUserId is the current or historical approver for the
 * workflow instance identified by `reference`. Approvers are assigned by user
 * id regardless of how the step resolved them (specific_user / role /
 * job_grade_at_least / manager), so this check stands on its own — no
 * manager-tier gate.
 */
async function isAssignedApprover(
  db: Db,
  callerUserId: string,
  reference: WorkflowReference,
): Promise<boolean> {
  const [instance] = await ('instanceId' in reference
    ? db
        .select({
          id: workflowInstances.id,
          currentApproverUserId: workflowInstances.currentApproverUserId,
        })
        .from(workflowInstances)
        .where(eq(workflowInstances.id, reference.instanceId))
        .limit(1)
    : db
        .select({
          id: workflowInstances.id,
          currentApproverUserId: workflowInstances.currentApproverUserId,
        })
        .from(workflowInstances)
        .where(
          and(
            eq(workflowInstances.requestType, reference.requestType),
            eq(workflowInstances.subjectId, reference.subjectId),
          ),
        )
        .orderBy(desc(workflowInstances.createdAt))
        .limit(1));

  if (!instance) return false;

  if (instance.currentApproverUserId === callerUserId) return true;

  const [historical] = await db
    .select({ id: workflowDecisions.id })
    .from(workflowDecisions)
    .where(
      and(
        eq(workflowDecisions.instanceId, instance.id),
        eq(workflowDecisions.resolvedApproverUserId, callerUserId),
      ),
    )
    .limit(1);

  return !!historical;
}

/**
 * Object-scoped view predicate for leave requests (no finance bypass).
 *
 * Rules (short-circuit order):
 * 1. hr/system_admin → allow
 * 2. owner → allow
 * 3. assigned workflow approver (current or historical, by user id) → allow.
 *    The user-id assignment is the authorization, so any role that workflow
 *    routed to (specific_user / role / job_grade_at_least / manager) passes.
 * 4. manager/director + direct report → allow
 * 5. deny
 */
export async function canViewRequestAsApprover(db: Db, args: ApproverScopeArgs): Promise<boolean> {
  if (isAdminRole(args.callerRoles)) return true;

  if (args.callerEmployeeId !== null && args.callerEmployeeId === args.targetEmployeeId) {
    return true;
  }

  if (args.workflowReference) {
    if (await isAssignedApprover(db, args.callerUserId, args.workflowReference)) return true;
  }

  if (isManagerTier(args.callerRoles) && args.callerEmployeeId !== null) {
    if (await isDirectManager(db, args.callerEmployeeId, args.targetEmployeeId)) return true;
  }

  return false;
}

/**
 * Object-scoped view predicate for reimbursement/travel requests (includes finance bypass).
 *
 * Rules (short-circuit order):
 * 1. hr/system_admin → allow
 * 2. finance → allow
 * 3. owner → allow
 * 4. assigned workflow approver (current or historical, by user id) → allow
 * 5. manager/director + direct report → allow
 * 6. deny
 */
export async function canViewRequestAsApproverOrFinance(
  db: Db,
  args: ApproverScopeArgs,
): Promise<boolean> {
  if (isAdminRole(args.callerRoles)) return true;
  if (args.callerRoles.includes('finance')) return true;

  if (args.callerEmployeeId !== null && args.callerEmployeeId === args.targetEmployeeId) {
    return true;
  }

  if (args.workflowReference) {
    if (await isAssignedApprover(db, args.callerUserId, args.workflowReference)) return true;
  }

  if (isManagerTier(args.callerRoles) && args.callerEmployeeId !== null) {
    if (await isDirectManager(db, args.callerEmployeeId, args.targetEmployeeId)) return true;
  }

  return false;
}
