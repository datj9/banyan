import { Global, Module } from '@nestjs/common';
import { SalaryAuditService } from '@/payroll/audit.service';

// Global (HR-42 Phase 6): the sensitive-access audit trail must be reachable
// from every feature module — payroll, employees self-service, recruitment
// offers, file downloads — so every sensitive read (incl system_admin and
// employee-self) can write a fail-closed audit row. Marking it @Global lets any
// controller inject SalaryAuditService without re-importing AuditModule.

@Global()
@Module({
  providers: [SalaryAuditService],
  exports: [SalaryAuditService],
})
export class AuditModule {}
