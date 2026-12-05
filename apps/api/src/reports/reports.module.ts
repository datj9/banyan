import { Module } from '@nestjs/common';
import { LlmModule } from '@/llm/llm.module';
import { AggregateService } from '@/reports/aggregate.service';
import { AiSummaryService } from '@/reports/ai-summary.service';
import { SheetsExportService } from '@/reports/sheets-export.service';
import { PdfBundleService } from '@/reports/pdf-bundle.service';
import { ReportsController } from '@/reports/reports.controller';
import { LeaveReportsController } from '@/reports/leave-reports.controller';
import { LeaveReportService } from '@/reports/leave-report.service';
import { LeaveBalanceReportService } from '@/reports/leave-balance-report.service';
import { PermissionsModule } from '@/permissions/permissions.module';

@Module({
  imports: [LlmModule, PermissionsModule],
  controllers: [ReportsController, LeaveReportsController],
  providers: [
    AggregateService,
    AiSummaryService,
    SheetsExportService,
    PdfBundleService,
    LeaveReportService,
    LeaveBalanceReportService,
  ],
  exports: [AggregateService, AiSummaryService],
})
export class ReportsModule {}
