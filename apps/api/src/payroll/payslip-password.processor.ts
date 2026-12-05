/**
 * PayslipPasswordProcessor (HR-43 WS3).
 *
 * Consumes jobs from the `payslip-password` BullMQ queue enqueued by
 * PayrollRunner.release(). For each job:
 *   1. Re-reads the payslip row — skips if password_emailed_at is already set
 *      (idempotency guard against queue retries and duplicate enqueues).
 *   2. Checks the `payslip_password` notification gate — skips + logs a
 *      structured `notification_suppressed` event when disabled (no PII logged).
 *   3. Sends a sensitive email via EmailService with the password in the body.
 *      The email is marked `sensitive: true` so EmailService / providers never
 *      log the subject or body (WS4 guard).
 *   4. Sets payslips.password_emailed_at on success.
 *
 * Mirrors the pattern of recruitment/offer-delivery.processor.ts.
 */
import {
  Injectable,
  OnApplicationBootstrap,
  OnApplicationShutdown,
  Inject,
  Logger,
} from '@nestjs/common';
import { Worker, type Job } from 'bullmq';
import { eq } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { payslips } from '@/db/schema';
import { EmailService } from '@/cron/email.service';
import { NotificationGateService } from '@/notifications/notification-gate.service';
import {
  PAYSLIP_PASSWORD_QUEUE_NAME,
  type PayslipPasswordJobData,
} from '@/payroll/payslip-password.tokens';
import { redisConnection } from '@/llm/llm.module';

const NOTIFICATION_KEY = 'payslip_password';

@Injectable()
export class PayslipPasswordProcessor implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(PayslipPasswordProcessor.name);
  private worker!: Worker;

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly emailService: EmailService,
    private readonly notificationGate: NotificationGateService,
  ) {}

  onApplicationBootstrap(): void {
    this.worker = new Worker<PayslipPasswordJobData>(
      PAYSLIP_PASSWORD_QUEUE_NAME,
      (job: Job<PayslipPasswordJobData>) => this.process(job),
      { connection: redisConnection() },
    );
    this.worker.on('failed', (job, err) => {
      this.logger.error(`payslip-password job ${job?.id ?? 'unknown'} failed: ${err.message}`);
    });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker.close();
  }

  private async process(job: Job<PayslipPasswordJobData>): Promise<void> {
    const { payslipId, email, employeeName, period, password } = job.data;

    // Idempotency check — skip if email was already sent (e.g. BullMQ retry).
    const [current] = await this.db
      .select({ passwordEmailedAt: payslips.passwordEmailedAt })
      .from(payslips)
      .where(eq(payslips.id, payslipId))
      .limit(1);

    if (!current) {
      this.logger.warn(`payslip-password job ${job.id}: payslip ${payslipId} not found — skipping`);
      return;
    }

    if (current.passwordEmailedAt !== null) {
      this.logger.log({
        event: 'payslip_password_already_sent',
        payslipId,
        passwordEmailedAt: current.passwordEmailedAt,
      });
      return;
    }

    // Notification gate check — no PII in the suppressed log.
    const isEnabled = await this.notificationGate.isEnabled(NOTIFICATION_KEY);
    if (!isEnabled) {
      this.logger.log({ event: 'notification_suppressed', key: NOTIFICATION_KEY });
      return;
    }

    const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? '';
    const portalLink = `${appUrl}/payslip`;

    const result = await this.emailService.send({
      to: email,
      subject: `Your payslip for ${period} is ready`,
      text: buildEmailBody(employeeName, period, password, portalLink),
      sensitive: true,
    });

    if (!result.ok) {
      // Let BullMQ retry — throw so the job lands in failed state.
      throw new Error(`email delivery failed: ${result.error}`);
    }

    await this.db
      .update(payslips)
      .set({ passwordEmailedAt: new Date() })
      .where(eq(payslips.id, payslipId));

    this.logger.log({
      event: 'payslip_password_sent',
      payslipId,
      // Log only the employeeId indirectly (from job.data) — NOT the email or password.
      period,
    });
  }
}

/**
 * Builds the plaintext email body.
 * The password is in the body so the employee can see it.
 * The body is NEVER logged (OutgoingEmail.sensitive = true + WS4 guards).
 */
function buildEmailBody(
  employeeName: string,
  period: string,
  password: string,
  portalLink: string,
): string {
  return [
    `Hi ${employeeName},`,
    '',
    `Your payslip for ${period} is now available in the HR portal.`,
    '',
    'Your payslip PDF is password-protected. Use the password below to open it:',
    '',
    `  ${password}`,
    '',
    `Download your payslip: ${portalLink}`,
    '',
    'If you have any questions, please contact the HR team.',
    '',
    '— HR',
  ].join('\n');
}
