import { Module, forwardRef } from '@nestjs/common';
import { WorkflowModule } from '@/workflow/workflow.module';
import { GoogleCalendarService } from '@/google-calendar/google-calendar.service';
import { GoogleCalendarSyncService } from '@/google-calendar/google-calendar-sync.service';
import { GoogleCalendarWebhookController } from '@/google-calendar/google-calendar-webhook.controller';
import { MyCalendarSyncController } from '@/google-calendar/my-calendar-sync.controller';
import { GoogleCalendarCron } from '@/google-calendar/google-calendar.cron';
import { LeaveAuditService } from '@/hr/leave-audit.service';
import { LlmModule } from '@/llm/llm.module';

@Module({
  imports: [forwardRef(() => WorkflowModule), LlmModule],
  controllers: [GoogleCalendarWebhookController, MyCalendarSyncController],
  providers: [
    GoogleCalendarService,
    GoogleCalendarSyncService,
    GoogleCalendarCron,
    LeaveAuditService,
  ],
  exports: [GoogleCalendarSyncService, GoogleCalendarService],
})
export class GoogleCalendarModule {}
