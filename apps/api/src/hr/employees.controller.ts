import {
  Controller,
  Get,
  Patch,
  Body,
  Req,
  UseGuards,
  Inject,
  BadRequestException,
} from '@nestjs/common';
import type { Request } from 'express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, Matches, ValidateIf, IsIn } from 'class-validator';
import { and, count, desc, eq, gte, lte } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { employees, leaveRequests, reimbursementClaims } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles, type AppRole } from '@/hr/roles.decorator';
import { ensureEmployee } from '@/hr/employee-context';
import { SalaryAuditService } from '@/payroll/audit.service';
import { auditEvent } from '@/payroll/audit-context';
import { CRYPTO_PROVIDER, type CryptoProvider } from '@/crypto/crypto.port';
import { decryptEmployeePii } from '@/auth/auth.service';

interface AuthedRequest extends Request {
  user: { id: string; email: string; role: AppRole; extraRoles?: AppRole[] };
}

export const DATE_FORMATS = ['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD', 'D MMM YYYY'] as const;

export class UpdateMeDto {
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @Matches(/^[A-Z]{3}$/, { message: 'defaultPayoutCurrency must be a 3-letter ISO 4217 code' })
  defaultPayoutCurrency?: string | null;

  @IsOptional()
  @IsIn(DATE_FORMATS)
  dateFormat?: (typeof DATE_FORMATS)[number];
}

@ApiTags('employees')
@ApiBearerAuth()
@Controller('employees')
@UseGuards(JwtAuthGuard, RolesGuard)
export class EmployeesController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CRYPTO_PROVIDER) private readonly crypto: CryptoProvider,
    // Required (HR-42): a self-service PII read/update must always be auditable.
    private readonly audit: SalaryAuditService,
  ) {}

  @Get('me')
  async me(@Req() req: AuthedRequest) {
    const emp = await ensureEmployee(this.db, req.user.email);
    // Fail-closed: an employee viewing their OWN full PII profile is logged.
    await this.audit.record(
      auditEvent(req, {
        employeeId: emp.id,
        ownerUserId: req.user.id,
        category: 'pii_address',
        fieldName: 'employee_self_profile',
        action: 'read',
        reasonCode: 'self_profile_view',
      }),
    );
    // Decrypt PII at rest (HR-42) before returning the self-profile.
    const employee = await decryptEmployeePii(this.crypto, emp);
    return { employee, role: req.user.role, extraRoles: req.user.extraRoles ?? [] };
  }

  @Patch('me')
  async patchMe(@Req() req: AuthedRequest, @Body() dto: UpdateMeDto) {
    const emp = await ensureEmployee(this.db, req.user.email);
    const patch: Record<string, unknown> = { updatedAt: new Date() };

    if (dto.defaultPayoutCurrency !== undefined) {
      if (dto.defaultPayoutCurrency !== null && !/^[A-Z]{3}$/.test(dto.defaultPayoutCurrency)) {
        throw new BadRequestException('defaultPayoutCurrency must be a 3-letter ISO 4217 code');
      }
      patch['defaultPayoutCurrency'] = dto.defaultPayoutCurrency;
    }

    if (dto.dateFormat !== undefined) {
      patch['dateFormat'] = dto.dateFormat;
    }

    await this.db.update(employees).set(patch).where(eq(employees.id, emp.id));

    const [updated] = await this.db
      .select()
      .from(employees)
      .where(eq(employees.id, emp.id))
      .limit(1);

    // Fail-closed: response re-reads the full PII row — log the self-update.
    await this.audit.record(
      auditEvent(req, {
        employeeId: emp.id,
        ownerUserId: req.user.id,
        category: 'pii_address',
        fieldName: 'employee_self_profile',
        action: 'write',
        reasonCode: 'self_profile_update',
      }),
    );

    // Decrypt PII at rest (HR-42) before returning the re-read self-profile.
    const employee = updated ? await decryptEmployeePii(this.crypto, updated) : updated;
    return { employee, role: req.user.role, extraRoles: req.user.extraRoles ?? [] };
  }

  @Get()
  @Roles('employee', 'hr', 'manager', 'director', 'system_admin')
  async list(@Req() req: AuthedRequest) {
    const { role } = req.user;

    const baseSelect = {
      id: employees.id,
      code: employees.employeeCode,
      fullName: employees.fullName,
      email: employees.email,
      jobGrade: employees.jobGrade,
      employmentStatus: employees.employmentStatus,
      salaryCurrency: employees.salaryCurrency,
      active: employees.active,
    };

    // HR and system_admin see everyone (active only)
    if (role === 'hr' || role === 'system_admin') {
      const rows = await this.db
        .select(baseSelect)
        .from(employees)
        .where(eq(employees.active, true))
        .orderBy(desc(employees.createdAt));
      return { employees: rows };
    }

    // Manager and director see their active direct reports
    if (role === 'manager' || role === 'director') {
      const me = await ensureEmployee(this.db, req.user.email);
      const rows = await this.db
        .select(baseSelect)
        .from(employees)
        .where(and(eq(employees.managerId, me.id), eq(employees.active, true)))
        .orderBy(desc(employees.createdAt));
      return { employees: rows };
    }

    // Employee sees only themselves — this returns their OWN full PII row.
    const me = await ensureEmployee(this.db, req.user.email);
    // Fail-closed: self PII read via the list endpoint is logged too.
    await this.audit.record(
      auditEvent(req, {
        employeeId: me.id,
        ownerUserId: req.user.id,
        category: 'pii_address',
        fieldName: 'employee_self_profile',
        action: 'read',
        reasonCode: 'self_profile_list',
      }),
    );
    // Decrypt PII at rest (HR-42) — this branch returns the employee's OWN row.
    const employee = await decryptEmployeePii(this.crypto, me);
    return { employees: [employee] };
  }

  @Get('stats')
  @Roles('hr', 'manager', 'director', 'system_admin')
  async stats() {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayEnd = new Date(todayStart.getTime() + 86_400_000 - 1);

    const [hc] = await this.db
      .select({ n: count() })
      .from(employees)
      .where(eq(employees.active, true));

    const [onLeave] = await this.db
      .select({ n: count() })
      .from(leaveRequests)
      .where(
        and(
          eq(leaveRequests.status, 'approved'),
          lte(leaveRequests.startDate, todayEnd),
          gte(leaveRequests.endDate, todayStart),
        ),
      );

    const [pendingClaims] = await this.db
      .select({ n: count() })
      .from(reimbursementClaims)
      .where(eq(reimbursementClaims.status, 'pending'));

    const [pendingLeave] = await this.db
      .select({ n: count() })
      .from(leaveRequests)
      .where(eq(leaveRequests.status, 'pending'));

    const payrollDay = 25;
    const year = now.getFullYear();
    const month = now.getDate() > payrollDay ? now.getMonth() + 1 : now.getMonth();
    const next = new Date(year, month, payrollDay);

    return {
      headcount: hc?.n ?? 0,
      onLeaveToday: onLeave?.n ?? 0,
      pendingClaims: pendingClaims?.n ?? 0,
      pendingLeave: pendingLeave?.n ?? 0,
      payrollNext: next.toISOString().slice(0, 10),
      payrollStatus: 'ready',
    };
  }
}
