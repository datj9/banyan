import { Injectable, Inject, Logger } from '@nestjs/common';
import { generateText } from 'ai';
import { eq, and, sql, isNotNull } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { workflowInstances, users, reimbursementClaims } from '@/db/schema';
import { LlmService } from '@/llm/llm.service';
import { EmailService } from '@/cron/email.service';
import { NotificationGateService } from '@/notifications/notification-gate.service';

const NOTIFICATION_KEY = 'approver_digest';

@Injectable()
export class ApproverDigestService {
  private readonly logger = new Logger(ApproverDigestService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly llm: LlmService,
    private readonly mail: EmailService,
    private readonly notificationGate: NotificationGateService,
  ) {}

  async run(): Promise<{ approversNotified: number; totalPending: number }> {
    const isEnabled = await this.notificationGate.isEnabled(NOTIFICATION_KEY);
    if (!isEnabled) {
      this.logger.log({ event: 'notification_suppressed', key: NOTIFICATION_KEY });
      return { approversNotified: 0, totalPending: 0 };
    }

    // Each row = one pending workflow instance with its current approver +
    // (when applicable) the corresponding reimbursement claim amount.
    const pending = await this.db
      .select({
        approverId: workflowInstances.currentApproverUserId,
        approverEmail: users.email,
        amount: reimbursementClaims.amountIdr,
      })
      .from(workflowInstances)
      .innerJoin(users, eq(workflowInstances.currentApproverUserId, users.id))
      .leftJoin(
        reimbursementClaims,
        and(
          eq(workflowInstances.requestType, sql`'reimbursement'`),
          eq(workflowInstances.subjectId, reimbursementClaims.id),
        ),
      )
      .where(
        and(
          eq(workflowInstances.status, 'pending'),
          isNotNull(workflowInstances.currentApproverUserId),
        ),
      );

    const byApprover = new Map<string, { email: string; count: number; total: number }>();
    for (const row of pending) {
      if (!row.approverId) continue;
      const prev = byApprover.get(row.approverId) ?? {
        email: row.approverEmail,
        count: 0,
        total: 0,
      };
      prev.count += 1;
      // row.amount is numeric(14,2) → string from Drizzle on reimbursement claims.
      // Wrap with Number() before summing.
      prev.total += Number(row.amount ?? 0);
      byApprover.set(row.approverId, prev);
    }

    let totalPending = 0;
    for (const [, info] of byApprover) {
      totalPending += info.count;
      const { text } = await generateText({
        model: await this.llm.fastModel(),
        prompt: `Write a 3-sentence email body for an HR approver. They have ${info.count} pending request(s) to review${info.total > 0 ? ` totalling ${info.total.toLocaleString()}` : ''}. Friendly, professional, action-oriented. No subject line.`,
      });
      await this.mail.send({
        to: info.email,
        subject: `${info.count} request(s) awaiting your approval`,
        text: `${text.trim()}\n\nReview: ${process.env.NEXT_PUBLIC_APP_URL ?? ''}/approvals`,
      });
    }

    this.logger.log({ event: 'approver_digest_done', approvers: byApprover.size, totalPending });
    return { approversNotified: byApprover.size, totalPending };
  }
}
