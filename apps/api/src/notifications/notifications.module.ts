import { Module } from '@nestjs/common';
import { PermissionsModule } from '@/permissions/permissions.module';
import { NotificationGateService } from '@/notifications/notification-gate.service';
import { NotificationsAdminController } from '@/notifications/notifications-admin.controller';
import { EmailRecipientFilterService } from '@/notifications/email-filter.service';
import { EmailFilterAdminController } from '@/notifications/email-filter-admin.controller';

@Module({
  imports: [PermissionsModule],
  controllers: [NotificationsAdminController, EmailFilterAdminController],
  providers: [NotificationGateService, EmailRecipientFilterService],
  exports: [NotificationGateService, EmailRecipientFilterService],
})
export class NotificationsModule {}
