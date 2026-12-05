import { Module, type Provider } from '@nestjs/common';
import { Queue } from 'bullmq';
import { InterviewsController } from '@/recruitment/interviews.controller';
import { InterviewFeedbackController } from '@/recruitment/interview-feedback.controller';
import { InterviewerController } from '@/recruitment/interviewer.controller';
import { PipelineController } from '@/recruitment/pipeline.controller';
import { JobOpeningsController } from '@/recruitment/job-openings.controller';
import { RoundTemplatesController } from '@/recruitment/round-templates.controller';
import { OffersController } from '@/recruitment/offers.controller';
import { OfferDeliveryProcessor } from '@/recruitment/offer-delivery.processor';
import { RejectWithdrawController } from '@/recruitment/reject-withdraw.controller';
import {
  OFFER_DELIVERY_QUEUE,
  OFFER_DELIVERY_QUEUE_NAME,
  type OfferDeliveryJobData,
} from '@/recruitment/offer-delivery.tokens';
import { redisConnection } from '@/llm/llm.module';
import { PermissionsModule } from '@/permissions/permissions.module';
import { CommonModule } from '@/common/common.module';
import { CronModule } from '@/cron/cron.module';
import { NotificationsModule } from '@/notifications/notifications.module';

const offerQueueProvider: Provider = {
  provide: OFFER_DELIVERY_QUEUE,
  useFactory: () =>
    new Queue<OfferDeliveryJobData>(OFFER_DELIVERY_QUEUE_NAME, { connection: redisConnection() }),
};

@Module({
  imports: [PermissionsModule, CommonModule, CronModule, NotificationsModule],
  controllers: [
    JobOpeningsController,
    InterviewsController,
    InterviewFeedbackController,
    InterviewerController,
    PipelineController,
    RoundTemplatesController,
    OffersController,
    RejectWithdrawController,
  ],
  providers: [offerQueueProvider, OfferDeliveryProcessor],
})
export class RecruitmentModule {}
