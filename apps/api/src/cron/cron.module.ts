import { Module } from '@nestjs/common';
import { LlmModule } from '@/llm/llm.module';
import { ReportsModule } from '@/reports/reports.module';
import { ApproverDigestService } from '@/cron/approver-digest.service';
import { FinanceDigestService } from '@/cron/finance-digest.service';
import { OverdueEscalationService } from '@/cron/overdue-escalation.service';
import { EmailService } from '@/cron/email.service';
import { CronScheduler } from '@/cron/cron.scheduler';
import { CronController } from '@/cron/cron.controller';
import { LeaveAccrualSyncService } from '@/hr/leave-accrual-sync.service';
import { NotificationsModule } from '@/notifications/notifications.module';

@Module({
  imports: [LlmModule, ReportsModule, NotificationsModule],
  controllers: [CronController],
  providers: [
    EmailService,
    ApproverDigestService,
    FinanceDigestService,
    OverdueEscalationService,
    LeaveAccrualSyncService,
    CronScheduler,
  ],
  exports: [LeaveAccrualSyncService, EmailService],
})
export class CronModule {}
