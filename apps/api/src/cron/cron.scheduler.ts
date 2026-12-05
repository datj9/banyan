import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ApproverDigestService } from '@/cron/approver-digest.service';
import { FinanceDigestService } from '@/cron/finance-digest.service';
import { OverdueEscalationService } from '@/cron/overdue-escalation.service';
import { LeaveAccrualSyncService } from '@/hr/leave-accrual-sync.service';

@Injectable()
export class CronScheduler {
  private readonly logger = new Logger(CronScheduler.name);

  constructor(
    private readonly approverDigest: ApproverDigestService,
    private readonly financeDigest: FinanceDigestService,
    private readonly escalation: OverdueEscalationService,
    private readonly leaveAccrualSync: LeaveAccrualSyncService,
  ) {}

  // Daily at 09:00 server time.
  @Cron('0 9 * * *', { name: 'approver-digest' })
  async runApproverDigest(): Promise<void> {
    if (!this.shouldRun()) return;
    try {
      await this.approverDigest.run();
    } catch (err) {
      this.logger.error({ err }, 'approver digest failed');
    }
  }

  // Mondays at 08:00 server time.
  @Cron('0 8 * * 1', { name: 'finance-digest' })
  async runFinanceDigest(): Promise<void> {
    if (!this.shouldRun()) return;
    try {
      await this.financeDigest.run();
    } catch (err) {
      this.logger.error({ err }, 'finance digest failed');
    }
  }

  // Every 6 hours.
  @Cron(CronExpression.EVERY_6_HOURS, { name: 'overdue-escalation' })
  async runOverdueEscalation(): Promise<void> {
    if (!this.shouldRun()) return;
    try {
      await this.escalation.run();
    } catch (err) {
      this.logger.error({ err }, 'overdue escalation failed');
    }
  }

  // Daily at 00:01 server time. The service no-ops on days that don't match
  // policy.accrualDay, so admins can edit which day-of-month accrual lands on
  // without redeploying.
  @Cron('1 0 * * *', { name: 'leave-accrual-sync' })
  async runLeaveAccrualSync(): Promise<void> {
    if (!this.shouldRun()) return;
    try {
      const result = await this.leaveAccrualSync.runDaily();
      if (!result.skipped) {
        this.logger.log(
          { event: 'leave_accrual_sync_ran', ...result },
          'leave accrual sync completed',
        );
      }
    } catch (err) {
      this.logger.error({ err }, 'leave accrual sync failed');
    }
  }

  // Single-instance gate. Set ENABLE_CRON=true on exactly one app instance to
  // avoid duplicate sends in horizontally-scaled deployments. Defaults to off.
  private shouldRun(): boolean {
    return process.env.ENABLE_CRON === 'true';
  }
}
