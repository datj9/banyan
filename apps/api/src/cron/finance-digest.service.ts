import { Injectable, Inject, Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { users } from '@/db/schema';
import { AggregateService } from '@/reports/aggregate.service';
import { AiSummaryService } from '@/reports/ai-summary.service';
import { EmailService } from '@/cron/email.service';
import { NotificationGateService } from '@/notifications/notification-gate.service';

const NOTIFICATION_KEY = 'finance_digest';

@Injectable()
export class FinanceDigestService {
  private readonly logger = new Logger(FinanceDigestService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly agg: AggregateService,
    private readonly summary: AiSummaryService,
    private readonly mail: EmailService,
    private readonly notificationGate: NotificationGateService,
  ) {}

  async run(): Promise<{ recipients: number; month: string }> {
    const now = new Date();
    const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

    const isEnabled = await this.notificationGate.isEnabled(NOTIFICATION_KEY);
    if (!isEnabled) {
      this.logger.log({ event: 'notification_suppressed', key: NOTIFICATION_KEY });
      return { recipients: 0, month };
    }

    const data = await this.agg.monthly(month);
    const summary = await this.summary.monthlySummary(data);

    const recipients = await this.db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.role, 'hr'));

    const link = `${process.env.NEXT_PUBLIC_APP_URL ?? ''}/admin/reports`;
    for (const u of recipients) {
      await this.mail.send({
        to: u.email,
        subject: `Weekly finance digest — ${month}`,
        text: `${summary}\n\nFull report: ${link}`,
      });
    }

    this.logger.log({ event: 'finance_digest_done', month, recipients: recipients.length });
    return { recipients: recipients.length, month };
  }
}
