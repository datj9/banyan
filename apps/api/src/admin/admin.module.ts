import { Module } from '@nestjs/common';
import { JobGradesController } from '@/admin/job-grades.controller';
import { WorkflowsController } from '@/admin/workflows.controller';
import { CostCentersController } from '@/admin/cost-centers.controller';
import { ClaimCategoriesController } from '@/admin/claim-categories.controller';
import { PerDiemRatesController } from '@/admin/per-diem-rates.controller';
import { PayrollCountriesController } from '@/admin/payroll-countries.controller';
import { PayrollConstantsController } from '@/admin/payroll-constants.controller';
import { PayrollBracketsController } from '@/admin/payroll-brackets.controller';
import { PayrollComponentsController } from '@/admin/payroll-components.controller';
import { PayrollProfilesController } from '@/admin/payroll-profiles.controller';
import { AdminEmployeesController } from '@/admin/employees.controller';
import { AuditController } from '@/admin/audit/audit.controller';
import { CandidatesController } from '@/admin/candidates.controller';
import { CandidateFilesController } from '@/admin/candidate-files.controller';
import {
  CandidateLifecycleController,
  EligibleInterviewersController,
} from '@/admin/candidate-lifecycle.controller';
import { RoundActionsController } from '@/admin/round-actions.controller';
import {
  CandidateBecomeEmployeeController,
  EmployeeBecomeEmployeeController,
} from '@/admin/become-employee.controller';
import { LeavePolicyController } from '@/admin/leave-policy.controller';
import { EmployeeLeaveOverridesController } from '@/admin/employee-leave-overrides.controller';
import { EmployeesImportController } from '@/admin/employees-import.controller';
import { EmployeesImportService } from '@/admin/employees-import.service';
import { CalendarSyncController } from '@/admin/calendar-sync.controller';
import { EmployeeDashboardController } from '@/admin/employee-dashboard.controller';
import { LeaveDashboardController } from '@/admin/leave-dashboard.controller';
import { ReimbursementDashboardController } from '@/admin/reimbursement-dashboard.controller';
import { TravelDashboardController } from '@/admin/travel-dashboard.controller';
import { TravelReportController } from '@/admin/travel-report.controller';
import { PublicHolidaysController } from '@/admin/public-holidays.controller';
import { OrgSettingsController } from '@/admin/org-settings.controller';
import { OrgPublicController } from '@/admin/org-public.controller';
import { OrgSettingsService } from '@/admin/org-settings.service';
import { WorkflowModule } from '@/workflow/workflow.module';
import { AuditModule } from '@/payroll/audit.module';
import { CountryAttributesModule } from '@/payroll/country-attributes.module';
import { LlmModule } from '@/llm/llm.module';
import { CommonModule } from '@/common/common.module';
import { AuthModule } from '@/auth/auth.module';
import { HrModule } from '@/hr/hr.module';
import { CronModule } from '@/cron/cron.module';
import { GoogleCalendarModule } from '@/google-calendar/google-calendar.module';
import { PermissionsModule } from '@/permissions/permissions.module';

@Module({
  imports: [
    WorkflowModule,
    AuditModule,
    CountryAttributesModule,
    LlmModule,
    CommonModule,
    AuthModule,
    HrModule,
    CronModule,
    GoogleCalendarModule,
    PermissionsModule,
  ],
  controllers: [
    JobGradesController,
    WorkflowsController,
    CostCentersController,
    ClaimCategoriesController,
    PerDiemRatesController,
    PayrollCountriesController,
    PayrollConstantsController,
    PayrollBracketsController,
    PayrollComponentsController,
    PayrollProfilesController,
    AdminEmployeesController,
    AuditController,
    EmployeeLeaveOverridesController,
    CandidatesController,
    CandidateFilesController,
    CandidateLifecycleController,
    EligibleInterviewersController,
    RoundActionsController,
    CandidateBecomeEmployeeController,
    EmployeeBecomeEmployeeController,
    LeavePolicyController,
    EmployeesImportController,
    CalendarSyncController,
    EmployeeDashboardController,
    LeaveDashboardController,
    ReimbursementDashboardController,
    TravelDashboardController,
    TravelReportController,
    PublicHolidaysController,
    OrgSettingsController,
    OrgPublicController,
  ],
  providers: [EmployeesImportService, OrgSettingsService],
})
export class AdminModule {}
