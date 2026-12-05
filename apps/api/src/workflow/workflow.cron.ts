import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { WorkflowService } from '@/workflow/workflow.service';

/**
 * Periodic SLA scan. Runs every 15 minutes and reassigns/marks any pending
 * instances whose slaDueAt has passed. Idempotent — calls after the first
 * one are no-ops because escalatedAt is set.
 */
@Injectable()
export class WorkflowEscalationCron {
  private readonly log = new Logger(WorkflowEscalationCron.name);

  constructor(private readonly wf: WorkflowService) {}

  @Cron(CronExpression.EVERY_30_MINUTES)
  async scan(): Promise<void> {
    try {
      const result = await this.wf.escalateOverdue();
      if (result.escalated > 0) {
        this.log.log(`[sla] escalated ${result.escalated}/${result.scanned} pending instances`);
      }
    } catch (err) {
      this.log.error(
        '[sla] escalation scan failed',
        err instanceof Error ? err.stack : String(err),
      );
    }
  }
}
