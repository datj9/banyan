import { Controller, Get, UseGuards, Inject } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { desc, eq } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { reimbursementClaims, leaveRequests, businessTravelRequests, employees } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';

@ApiTags('approvals')
@ApiBearerAuth()
@Controller('approvals')
@UseGuards(JwtAuthGuard, RolesGuard)
export class ApprovalsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  @Roles('hr', 'manager', 'director', 'system_admin')
  async queue() {
    const claims = await this.db
      .select({
        id: reimbursementClaims.id,
        type: reimbursementClaims.category,
        originalAmount: reimbursementClaims.originalAmount,
        originalCurrency: reimbursementClaims.currency,
        homeAmount: reimbursementClaims.convertedAmount,
        homeCurrency: reimbursementClaims.convertedCurrency,
        status: reimbursementClaims.status,
        desc: reimbursementClaims.description,
        at: reimbursementClaims.submittedAt,
        employee: employees.fullName,
        role: employees.jobGrade,
      })
      .from(reimbursementClaims)
      .innerJoin(employees, eq(employees.id, reimbursementClaims.employeeId))
      // Drafts (status 'draft') are intentionally excluded — they have not been submitted.
      // change_requested claims reappear after the employee resubmits (status returns to 'pending').
      .where(eq(reimbursementClaims.status, 'pending'))
      .orderBy(desc(reimbursementClaims.submittedAt));

    const leaves = await this.db
      .select({
        id: leaveRequests.id,
        type: leaveRequests.leaveType,
        status: leaveRequests.status,
        at: leaveRequests.submittedAt,
        employee: employees.fullName,
        role: employees.jobGrade,
      })
      .from(leaveRequests)
      .innerJoin(employees, eq(employees.id, leaveRequests.employeeId))
      .where(eq(leaveRequests.status, 'pending'))
      .orderBy(desc(leaveRequests.submittedAt));

    const travels = await this.db
      .select({
        id: businessTravelRequests.id,
        destination: businessTravelRequests.destination,
        status: businessTravelRequests.status,
        at: businessTravelRequests.submittedAt,
        employee: employees.fullName,
        role: employees.jobGrade,
      })
      .from(businessTravelRequests)
      .innerJoin(employees, eq(employees.id, businessTravelRequests.employeeId))
      .where(eq(businessTravelRequests.status, 'pending'))
      .orderBy(desc(businessTravelRequests.submittedAt));

    return {
      reimbursement: claims,
      leave: leaves,
      travel: travels,
    };
  }
}
