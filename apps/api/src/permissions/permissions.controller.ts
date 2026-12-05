import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsString, Matches, MaxLength } from 'class-validator';
import { ApiProperty, ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import type { AppRole } from '@/hr/roles.decorator';
import { PermissionsService } from '@/permissions/permissions.service';

const ROLES: AppRole[] = [
  'employee',
  'manager',
  'hr',
  'director',
  'system_admin',
  'finance',
  'interviewer',
];

interface AuthedRequest extends Request {
  user: { id: string; email: string; role: AppRole; extraRoles?: AppRole[] };
}

export class UpdateRoleRoutesDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  @Matches(/^[a-z][a-zA-Z0-9.:-]{0,119}$/, { each: true })
  routeKeys!: string[];
}

@ApiTags('permissions')
@ApiBearerAuth()
@Controller('permissions')
@UseGuards(JwtAuthGuard)
export class PermissionsController {
  constructor(private readonly permissions: PermissionsService) {}

  @Get('me')
  myRoutes(@Req() req: AuthedRequest) {
    const effective: AppRole[] = [req.user.role, ...(req.user.extraRoles ?? [])];
    const combined = new Set<string>();
    for (const role of effective) {
      for (const key of this.permissions.getRoutesForRole(role)) {
        combined.add(key);
      }
    }
    return { routeKeys: Array.from(combined) };
  }

  @Get('admin/catalog')
  @UseGuards(RolesGuard)
  @Roles('system_admin')
  catalog() {
    return {
      catalog: [
        { key: 'home', path: '/home', group: 'general', label: 'Home' },
        { key: 'profile', path: '/profile', group: 'general', label: 'Profile' },
        {
          key: 'profile.changePassword',
          path: '/profile/change-password',
          group: 'general',
          label: 'Change Password',
        },
        { key: 'feedback', path: '/feedback', group: 'general', label: 'Feedback' },
        {
          key: 'help.employee',
          path: '/help/employee',
          group: 'general',
          label: 'Help (Employee)',
        },
        { key: 'help.manager', path: '/help/manager', group: 'general', label: 'Help (Manager)' },
        { key: 'help.admin', path: '/help/admin', group: 'general', label: 'Help (Admin)' },
        {
          key: 'reimbursement',
          path: '/reimbursement',
          group: 'self-service',
          label: 'Reimbursement',
        },
        {
          key: 'reimbursement.new',
          path: '/reimbursement/new',
          group: 'self-service',
          label: 'New Reimbursement',
        },
        {
          key: 'reimbursement.detail',
          path: '/reimbursement/:id',
          group: 'self-service',
          label: 'Reimbursement Detail',
        },
        { key: 'leave', path: '/leave', group: 'self-service', label: 'Leave' },
        { key: 'leave.new', path: '/leave/new', group: 'self-service', label: 'New Leave' },
        { key: 'leave.audit', path: '/leave/audit', group: 'self-service', label: 'Leave Audit' },
        { key: 'travel', path: '/travel', group: 'self-service', label: 'Business Travel' },
        {
          key: 'travel.new',
          path: '/travel/new',
          group: 'self-service',
          label: 'New Travel Request',
        },
        { key: 'payslip', path: '/payslip', group: 'self-service', label: 'Payslip' },
        { key: 'approvals', path: '/approvals', group: 'approvals', label: 'Approvals' },
        { key: 'team', path: '/team', group: 'approvals', label: 'Team' },
        {
          key: 'admin.invite',
          path: '/admin/invite',
          group: 'admin-org',
          label: 'Invite Employee',
        },
        {
          key: 'admin.employees',
          path: '/admin/employees',
          group: 'admin-org',
          label: 'Employee Directory',
        },
        {
          key: 'admin.employees.import',
          path: '/admin/employees/import',
          group: 'admin-org',
          label: 'Import Employees',
        },
        {
          key: 'admin.jobGrades',
          path: '/admin/job-grades',
          group: 'admin-org',
          label: 'Job Grades',
        },
        {
          key: 'admin.costCenters',
          path: '/admin/cost-centers',
          group: 'admin-org',
          label: 'Cost Centers',
        },
        {
          key: 'admin.claimCategories',
          path: '/admin/claim-categories',
          group: 'admin-org',
          label: 'Claim Categories',
        },
        {
          key: 'admin.perDiemRates',
          path: '/admin/per-diem-rates',
          group: 'admin-org',
          label: 'Per Diem Rates',
        },
        {
          key: 'admin.leavePolicy',
          path: '/admin/leave-policy',
          group: 'admin-org',
          label: 'Leave Policy',
        },
        {
          key: 'admin.workflows',
          path: '/admin/workflows',
          group: 'admin-org',
          label: 'Workflows',
        },
        {
          key: 'admin.unassignedApprovals',
          path: '/admin/unassigned-approvals',
          group: 'admin-org',
          label: 'Unassigned Approvals',
        },
        {
          key: 'admin.payroll.countries',
          path: '/admin/payroll/countries',
          group: 'admin-payroll',
          label: 'Payroll Countries',
        },
        {
          key: 'admin.payroll.constants',
          path: '/admin/payroll/constants',
          group: 'admin-payroll',
          label: 'Payroll Constants',
        },
        {
          key: 'admin.payroll.brackets',
          path: '/admin/payroll/brackets',
          group: 'admin-payroll',
          label: 'Tax Brackets',
        },
        {
          key: 'admin.payroll.components',
          path: '/admin/payroll/components',
          group: 'admin-payroll',
          label: 'Payroll Components',
        },
        {
          key: 'admin.payroll.profiles',
          path: '/admin/payroll/profiles',
          group: 'admin-payroll',
          label: 'Payroll Profiles',
        },
        {
          key: 'admin.payroll.runs',
          path: '/admin/payroll/runs',
          group: 'admin-payroll',
          label: 'Payroll Runs',
        },
        {
          key: 'admin.payroll.runDetail',
          path: '/admin/payroll/runs/:id',
          group: 'admin-payroll',
          label: 'Payroll Run Detail',
        },
        {
          key: 'admin.payroll.settings',
          path: '/admin/payroll/settings',
          group: 'admin-payroll',
          label: 'Payroll Settings',
        },
        {
          key: 'admin.jobOpenings',
          path: '/admin/job-openings',
          group: 'admin-recruitment',
          label: 'Job Openings',
        },
        {
          key: 'admin.candidates',
          path: '/admin/candidates',
          group: 'admin-recruitment',
          label: 'Candidates',
        },
        {
          key: 'admin.candidateDetail',
          path: '/admin/candidates/:id',
          group: 'admin-recruitment',
          label: 'Candidate Detail',
        },
        {
          key: 'admin.interviews',
          path: '/admin/interviews',
          group: 'admin-recruitment',
          label: 'Interviews',
        },
        {
          key: 'admin.interviewFeedback',
          path: '/admin/interviews/:id/feedback',
          group: 'admin-recruitment',
          label: 'Interview Feedback',
        },
        {
          key: 'interviewer.myInterviews',
          path: '/interviewer/my-interviews',
          group: 'interviewer',
          label: 'My Interviews',
        },
        {
          key: 'admin.pipeline',
          path: '/admin/pipeline',
          group: 'admin-recruitment',
          label: 'Pipeline',
        },
        {
          key: 'admin.roundTemplates',
          path: '/admin/round-templates',
          group: 'admin-recruitment',
          label: 'Round Templates',
        },
        {
          key: 'admin.offers',
          path: '/admin/candidates/:id/offer',
          group: 'admin-recruitment',
          label: 'Offers',
        },
        // Recruitment action permissions
        {
          key: 'recruitment.candidate.moveToInterviewing',
          path: 'POST /admin/candidates/:id/move-to-interviewing',
          group: 'admin-recruitment-actions',
          label: 'Move Candidate to Interviewing',
        },
        {
          key: 'recruitment.candidate.scheduleRound',
          path: 'POST /admin/candidates/:id/rounds',
          group: 'admin-recruitment-actions',
          label: 'Schedule Interview Round',
        },
        {
          key: 'recruitment.candidate.sendOffer',
          path: 'POST /admin/candidates/:id/offer',
          group: 'admin-recruitment-actions',
          label: 'Send Offer Letter',
        },
        {
          key: 'recruitment.candidate.acceptOffer',
          path: 'POST /admin/candidates/:id/offer/accept',
          group: 'admin-recruitment-actions',
          label: 'Record Offer Acceptance',
        },
        {
          key: 'recruitment.candidate.declineOffer',
          path: 'POST /admin/candidates/:id/offer/decline',
          group: 'admin-recruitment-actions',
          label: 'Record Offer Decline',
        },
        {
          key: 'recruitment.candidate.reject',
          path: 'POST /admin/candidates/:id/reject',
          group: 'admin-recruitment-actions',
          label: 'Reject Candidate',
        },
        {
          key: 'recruitment.candidate.withdraw',
          path: 'POST /admin/candidates/:id/withdraw',
          group: 'admin-recruitment-actions',
          label: 'Withdraw Candidate',
        },
        {
          key: 'recruitment.candidate.createEmployeeDraft',
          path: 'POST /admin/candidates/:id/become-employee/draft',
          group: 'admin-recruitment-actions',
          label: 'Create Employee Draft',
        },
        {
          key: 'recruitment.employee.captureEmployment',
          path: 'PATCH /admin/employees/:id/employment',
          group: 'admin-recruitment-actions',
          label: 'Capture Employment Details',
        },
        {
          key: 'recruitment.employee.capturePayroll',
          path: 'PATCH /admin/employees/:id/payroll-setup',
          group: 'admin-recruitment-actions',
          label: 'Capture Payroll Setup',
        },
        {
          key: 'recruitment.employee.activate',
          path: 'POST /admin/employees/:id/activate',
          group: 'admin-recruitment-actions',
          label: 'Activate Draft Employee',
        },
        { key: 'admin.reports', path: '/admin/reports', group: 'admin-reports', label: 'Reports' },
        {
          key: 'admin.audit.salary',
          path: '/admin/audit/salary',
          group: 'admin-reports',
          label: 'Salary Audit',
        },
        {
          key: 'admin.audit.leave',
          path: '/admin/audit/leave',
          group: 'admin-reports',
          label: 'Leave Audit',
        },
        {
          key: 'admin.feedback',
          path: '/admin/feedback',
          group: 'admin-system',
          label: 'Feedback',
        },
        {
          key: 'admin.upgradePlans',
          path: '/admin/upgrade-plans',
          group: 'admin-system',
          label: 'Upgrade Plans',
        },
        {
          key: 'admin.upgradePlanDetail',
          path: '/admin/upgrade-plans/:id',
          group: 'admin-system',
          label: 'Upgrade Plan Detail',
        },
        {
          key: 'admin.permissions',
          path: '/admin/permissions',
          group: 'admin-system',
          label: 'Permissions',
        },
        {
          key: 'admin.calendarSync',
          path: '/admin/calendar-sync',
          group: 'admin-system',
          label: 'Google Calendar Sync',
        },
        {
          key: 'admin.orgSettings',
          path: '/admin/org-settings',
          group: 'admin-system',
          label: 'Organization Branding',
        },
      ],
    };
  }

  @Get('admin/matrix')
  @UseGuards(RolesGuard)
  @Roles('system_admin')
  async matrix() {
    return { matrix: await this.permissions.getMatrix() };
  }

  @Put('admin/matrix/:role')
  @UseGuards(RolesGuard)
  @Roles('system_admin')
  async updateRoleRoutes(
    @Param('role') role: string,
    @Body() dto: UpdateRoleRoutesDto,
    @Req() req: AuthedRequest,
  ) {
    if (!ROLES.includes(role as AppRole)) {
      throw new BadRequestException(`invalid role: ${role}`);
    }
    await this.permissions.setRoleRoutes(
      role as AppRole,
      dto.routeKeys,
      req.user.id,
      req.user.email,
    );
    return { ok: true };
  }
}
