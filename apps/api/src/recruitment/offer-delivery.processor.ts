/**
 * Offer-delivery worker (HR-18 slice 5).
 *
 * Fetches the PDF from S3, hands it + the email body to EmailService, and
 * flips offers.delivery_state to `delivered` or `failed` based on the
 * mailer's structured SendResult. The mailer's dry-run path (no
 * RESEND_API_KEY) returns ok=true, so dev runs end in `delivered` without
 * a real SMTP round-trip.
 */
import {
  Injectable,
  OnApplicationBootstrap,
  OnApplicationShutdown,
  Inject,
  Logger,
} from '@nestjs/common';
import { Worker, type Job } from 'bullmq';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { eq } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { offers } from '@/db/schema';
import { EmailService } from '@/cron/email.service';
import { S3ClientService } from '@/common/s3-client.service';
import {
  OFFER_DELIVERY_QUEUE_NAME,
  type OfferDeliveryJobData,
} from '@/recruitment/offer-delivery.tokens';
import { NotificationGateService } from '@/notifications/notification-gate.service';
import { redisConnection } from '@/llm/llm.module';

const NOTIFICATION_KEY = 'offer_delivery';

@Injectable()
export class OfferDeliveryProcessor implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(OfferDeliveryProcessor.name);
  private worker!: Worker;

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly email: EmailService,
    private readonly s3: S3ClientService,
    private readonly notificationGate: NotificationGateService,
  ) {}

  onApplicationBootstrap(): void {
    this.worker = new Worker<OfferDeliveryJobData>(
      OFFER_DELIVERY_QUEUE_NAME,
      (job: Job<OfferDeliveryJobData>) => this.process(job),
      { connection: redisConnection() },
    );
    this.worker.on('failed', (job, err) => {
      this.logger.error(`offer-delivery job ${job?.id ?? 'unknown'} failed: ${err.message}`);
    });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker.close();
  }

  private async process(job: Job<OfferDeliveryJobData>): Promise<void> {
    const data = job.data;

    const isEnabled = await this.notificationGate.isEnabled(NOTIFICATION_KEY);
    if (!isEnabled) {
      this.logger.log({ event: 'notification_suppressed', key: NOTIFICATION_KEY });
      await this.markFailed(data.offerId, 'notification_suppressed');
      return;
    }

    let pdf: Buffer;
    try {
      pdf = await this.fetchPdf(data.letterS3Bucket, data.letterS3Key);
    } catch (err) {
      await this.markFailed(data.offerId, `failed-to-fetch-pdf: ${(err as Error).message}`);
      return;
    }

    let result: import('@/cron/email.service').SendResult;
    try {
      result = await this.email.send({
        to: data.to,
        subject: data.subject,
        text: data.text,
        attachments: [
          {
            filename: `offer-${data.candidateFullName.replace(/[^a-zA-Z0-9._-]/g, '_')}.pdf`,
            content: pdf,
            contentType: 'application/pdf',
          },
        ],
      });
    } catch (err) {
      await this.markFailed(data.offerId, `mailer-exception: ${(err as Error).message}`);
      return;
    }

    if (result.ok) {
      await this.db
        .update(offers)
        .set({ deliveryState: 'delivered', deliveredAt: new Date(), updatedAt: new Date() })
        .where(eq(offers.id, data.offerId));
    } else {
      await this.markFailed(data.offerId, result.error);
    }
  }

  private async markFailed(offerId: string, error: string): Promise<void> {
    await this.db
      .update(offers)
      .set({
        deliveryState: 'failed',
        deliveryError: error.slice(0, 500),
        updatedAt: new Date(),
      })
      .where(eq(offers.id, offerId));
  }

  private async fetchPdf(bucket: string, key: string): Promise<Buffer> {
    const cmd = new GetObjectCommand({ Bucket: bucket, Key: key });
    const res = await this.s3.client.send(cmd);
    const stream = res.Body as NodeJS.ReadableStream;
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string));
    }
    return Buffer.concat(chunks);
  }
}
