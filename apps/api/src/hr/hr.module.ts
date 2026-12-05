import { Module } from '@nestjs/common';
import { ReimbursementController } from '@/hr/reimbursement.controller';
import { ReimbursementReportController } from '@/hr/reimbursement-report.controller';
import { LeaveController } from '@/hr/leave.controller';
import { TravelController } from '@/hr/travel.controller';
import { PayrollController } from '@/hr/payroll.controller';
import { ApprovalsController } from '@/hr/approvals.controller';
import { EmployeesController } from '@/hr/employees.controller';
import { FilesController } from '@/hr/files.controller';
import { LeaveFilesController } from '@/hr/leave-files.controller';
import { LeaveAuditService } from '@/hr/leave-audit.service';
import { TravelExpenseAuditService } from '@/hr/travel-expense-audit.service';
import { TravelExpenseService } from '@/hr/travel-expense.service';
import { OpenExchangeRatesFxService } from '@/hr/openexchangerates-fx.service';
import { ExchangeRateService } from '@/hr/exchange-rate.service';
import { ExchangeRateAutoFetchService } from '@/hr/exchange-rate-auto-fetch.service';
import { AdminExchangeRatesController } from '@/hr/admin-exchange-rates.controller';
import { HolidaysController } from '@/hr/holidays/holidays.controller';
import { HolidaysService } from '@/hr/holidays/holidays.service';
import { WorkflowModule } from '@/workflow/workflow.module';
import { AuditModule } from '@/payroll/audit.module';
import { PayrollModule } from '@/payroll/payroll.module';
import { CronModule } from '@/cron/cron.module';
import { CommonModule } from '@/common/common.module';
import { GoogleCalendarModule } from '@/google-calendar/google-calendar.module';
import { LeaveCreateService } from '@/hr/leave-create.service';
import { ReimbursementCreateService } from '@/hr/reimbursement-create.service';
import { TravelCreateService } from '@/hr/travel-create.service';

@Module({
  imports: [
    WorkflowModule,
    AuditModule,
    PayrollModule,
    CronModule,
    CommonModule,
    GoogleCalendarModule,
  ],
  controllers: [
    ReimbursementController,
    ReimbursementReportController,
    LeaveController,
    TravelController,
    PayrollController,
    ApprovalsController,
    EmployeesController,
    FilesController,
    LeaveFilesController,
    HolidaysController,
    AdminExchangeRatesController,
  ],
  providers: [
    LeaveAuditService,
    HolidaysService,
    TravelExpenseAuditService,
    TravelExpenseService,
    OpenExchangeRatesFxService,
    ExchangeRateService,
    ExchangeRateAutoFetchService,
    LeaveCreateService,
    ReimbursementCreateService,
    TravelCreateService,
  ],
  exports: [
    LeaveAuditService,
    HolidaysService,
    TravelExpenseAuditService,
    TravelExpenseService,
    OpenExchangeRatesFxService,
    ExchangeRateService,
    ExchangeRateAutoFetchService,
    LeaveCreateService,
    ReimbursementCreateService,
    TravelCreateService,
  ],
})
export class HrModule {}
