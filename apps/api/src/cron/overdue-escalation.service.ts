import { Injectable, Inject, Logger } from '@nestjs/common';
import { and, eq, isNotNull, lt } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { workflowInstances, users, employees, reimbursementClaims } from '@/db/schema';
import { EmailService } from '@/cron/email.service';
import { NotificationGateService } from '@/notifications/notification-gate.service';

const OVERDUE_DAYS = 3;
const NOTIFICATION_KEY = 'overdue_escalation';

@Injectable()
export class OverdueEscalationService {
  private readonly logger = new Logger(OverdueEscalationService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly mail: EmailService,
    private readonly notificationGate: NotificationGateService,
  ) {}

  async run(): Promise<{ escalated: number; approvers: number }> {
    const isEnabled = await this.notificationGate.isEnabled(NOTIFICATION_KEY);
    if (!isEnabled) {
      this.logger.log({ event: 'notification_suppressed', key: NOTIFICATION_KEY });
      return { escalated: 0, approvers: 0 };
    }

    const cutoff = new Date(Date.now() - OVERDUE_DAYS * 24 * 60 * 60 * 1000);
    // submittedAt is on the claim, not the workflow. Join through to get it.
    const overdue = await this.db
      .select({
        instanceId: workflowInstances.id,
        approverId: workflowInstances.currentApproverUserId,
        approverEmail: users.email,
        employeeName: employees.fullName,
        amount: reimbursementClaims.amountIdr,
        currency: reimbursementClaims.currency,
        vendor: reimbursementClaims.vendor,
        submittedAt: reimbursementClaims.submittedAt,
      })
      .from(workflowInstances)
      .innerJoin(reimbursementClaims, eq(workflowInstances.subjectId, reimbursementClaims.id))
      .innerJoin(employees, eq(reimbursementClaims.employeeId, employees.id))
      .innerJoin(users, eq(workflowInstances.currentApproverUserId, users.id))
      .where(
        and(
          eq(workflowInstances.status, 'pending'),
          eq(workflowInstances.requestType, 'reimbursement'),
          isNotNull(workflowInstances.currentApproverUserId),
          lt(reimbursementClaims.submittedAt, cutoff),
        ),
      );

    const byApprover = new Map<string, { email: string; rows: typeof overdue }>();
    for (const row of overdue) {
      if (!row.approverId) continue;
      const prev = byApprover.get(row.approverId) ?? { email: row.approverEmail, rows: [] };
      prev.rows.push(row);
      byApprover.set(row.approverId, prev);
    }

    const link = `${process.env.NEXT_PUBLIC_APP_URL ?? ''}/approvals`;
    const cc = process.env.HR_MANAGER_EMAIL;
    for (const [, info] of byApprover) {
      const lines = info.rows
        .map(
          (r) =>
            `- ${r.employeeName}: ${r.amount.toLocaleString()} ${r.currency} (${r.vendor ?? 'no vendor'})`,
        )
        .join('\n');
      await this.mail.send({
        to: info.email,
        cc,
        subject: `[ESCALATION] ${info.rows.length} claim(s) overdue >${OVERDUE_DAYS} days`,
        text: `The following claims have been pending more than ${OVERDUE_DAYS} days:\n\n${lines}\n\nReview: ${link}`,
      });
    }

    this.logger.log({
      event: 'overdue_escalation_done',
      escalated: overdue.length,
      approvers: byApprover.size,
    });
    return { escalated: overdue.length, approvers: byApprover.size };
  }
}
