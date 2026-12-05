import { Module } from '@nestjs/common';
import { FeedbackController } from '@/feedback/feedback.controller';
import { AuthModule } from '@/auth/auth.module';

@Module({
  imports: [AuthModule],
  controllers: [FeedbackController],
})
export class FeedbackModule {}
