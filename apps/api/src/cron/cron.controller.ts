import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CronAuthGuard } from '@/cron/cron-auth.guard';
import { ApproverDigestService } from '@/cron/approver-digest.service';
import { FinanceDigestService } from '@/cron/finance-digest.service';
import { OverdueEscalationService } from '@/cron/overdue-escalation.service';
import { LeaveAccrualSyncService } from '@/hr/leave-accrual-sync.service';

// Manual-trigger endpoints. Auth via Bearer CRON_SECRET, intended for
// external schedulers (GitHub Actions, AWS EventBridge) — independent of the
// in-process @nestjs/schedule scheduler.
@ApiTags('cron')
@Controller('cron')
@UseGuards(CronAuthGuard)
export class CronController {
  constructor(
    private readonly approverDigest: ApproverDigestService,
    private readonly financeDigest: FinanceDigestService,
    private readonly escalation: OverdueEscalationService,
    private readonly leaveAccrualSync: LeaveAccrualSyncService,
  ) {}

  @Get('digest-approver')
  async digestApprover() {
    const result = await this.approverDigest.run();
    return { ok: true, ranAt: new Date().toISOString(), ...result };
  }

  @Get('digest-finance')
  async digestFinance() {
    const result = await this.financeDigest.run();
    return { ok: true, ranAt: new Date().toISOString(), ...result };
  }

  @Get('escalate-overdue')
  async escalateOverdue() {
    const result = await this.escalation.run();
    return { ok: true, ranAt: new Date().toISOString(), ...result };
  }

  // Manual leave accrual run. Bypasses the day-of-month gate so HR can force a
  // resync after policy edits or to back-fill a missed cron run. Self-healing
  // because the formula is stateless.
  @Get('sync-leave-accruals')
  async syncLeaveAccruals() {
    const now = new Date();
    const result = await this.leaveAccrualSync.runDaily(now, now);
    return { ok: true, ranAt: now.toISOString(), ...result };
  }
}
