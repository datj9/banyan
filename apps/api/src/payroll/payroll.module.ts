import { Module } from '@nestjs/common';
import { Queue } from 'bullmq';
import { PayrollController } from '@/payroll/payroll.controller';
import { PayrollAdminController } from '@/payroll/payroll-admin.controller';
import { PayrollRunner } from '@/payroll/payroll.runner';
import { ExportsController, PayrollSettingsController } from '@/payroll/exports/exports.controller';
import { AuditModule } from '@/payroll/audit.module';
import { PermissionsModule } from '@/permissions/permissions.module';
import { CronModule } from '@/cron/cron.module';
import { NotificationsModule } from '@/notifications/notifications.module';
import { PayslipPasswordProcessor } from '@/payroll/payslip-password.processor';
import {
  PAYSLIP_PASSWORD_QUEUE,
  PAYSLIP_PASSWORD_QUEUE_NAME,
} from '@/payroll/payslip-password.tokens';
import { redisConnection } from '@/llm/llm.module';

// Lane 0 ships the read-only PayrollController (GET /payroll/countries).
// Lane C adds PayrollRunner + PayrollAdminController for the pay run lifecycle.
// Lane G adds ExportsController + PayrollSettingsController.
// AuditModule (Lane H) provides SalaryAuditService — wired here so the runner,
// admin controller, and exports controller all log to salary_access_log.
// PermissionsModule (HR-42) provides PermissionsService for the RoutePermissionGuard
// now guarding the admin + exports controllers.
// HR-43: CronModule provides EmailService (for PayslipPasswordProcessor);
// NotificationsModule provides NotificationGateService; queue provider + processor
// handle password delivery.

const payslipPasswordQueueProvider = {
  provide: PAYSLIP_PASSWORD_QUEUE,
  useFactory: () => new Queue(PAYSLIP_PASSWORD_QUEUE_NAME, { connection: redisConnection() }),
};

@Module({
  imports: [AuditModule, PermissionsModule, CronModule, NotificationsModule],
  controllers: [
    PayrollController,
    PayrollAdminController,
    ExportsController,
    PayrollSettingsController,
  ],
  providers: [PayrollRunner, payslipPasswordQueueProvider, PayslipPasswordProcessor],
  exports: [PayrollRunner, payslipPasswordQueueProvider],
})
export class PayrollModule {}
