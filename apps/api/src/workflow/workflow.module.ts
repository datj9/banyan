import { Module, forwardRef } from '@nestjs/common';
import { WorkflowService } from '@/workflow/workflow.service';
import { WorkflowController } from '@/workflow/workflow.controller';
import { WorkflowEscalationCron } from '@/workflow/workflow.cron';
import { GoogleCalendarModule } from '@/google-calendar/google-calendar.module';

@Module({
  imports: [forwardRef(() => GoogleCalendarModule)],
  providers: [WorkflowService, WorkflowEscalationCron],
  controllers: [WorkflowController],
  exports: [WorkflowService],
})
export class WorkflowModule {}
