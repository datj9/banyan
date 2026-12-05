/**
 * Become-an-Employee wizard endpoints (HR-18 slice 6).
 *
 * Splits the conversion into four idempotent steps so HR can resume after a
 * partial fill:
 *   1. POST  /admin/candidates/:id/become-employee/draft
 *   2. PATCH /admin/employees/:id/employment
 *   3. PATCH /admin/employees/:id/payroll-setup
 *   4. POST  /admin/employees/:id/activate
 *
 * Each PATCH validates the target row is still draft. Activation flips
 * employee.active=true + employmentStatus, links the candidate, and advances
 * the candidate stage to 'hired' transactionally.
 *
 * Payroll PII (bank account, tax id, base salary) is encrypted via the
 * existing encryption helper; every write appends a salary_access_log row
 * with reason_code='onboarding' for the audit trail.
 */
import {
  Body,
  Controller,
  Inject,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
  HttpStatus,
} from '@nestjs/common';
import { StructuredHttpException } from '@/common/errors/structured-http.exception';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import {
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  IsDateString,
} from 'class-validator';
import { Type } from 'class-transformer';
import { and, eq } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import {
  candidates,
  employees,
  employeePayrollProfiles,
  offers,
  salaryAccessLog,
} from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';
import { CRYPTO_PROVIDER, type CryptoProvider } from '@/crypto/crypto.port';
import { appendCandidateEvent } from '@/recruitment/candidate-events';
import { isRecruitmentLifecycleV2Enabled } from '@/recruitment/feature-flags';
import type { AppRole } from '@/hr/roles.decorator';

interface AuthedRequest extends Request {
  user: { id: string; email: string; role: AppRole };
}

function assertEnabled(): void {
  if (!isRecruitmentLifecycleV2Enabled()) {
    throw new ServiceUnavailableException('recruitment lifecycle v2 is disabled');
  }
}

// All non-draft statuses an HR user can activate a draft into.
const ACTIVATABLE_STATUSES = [
  'permanent',
  'probation',
  'contract_1',
  'contract_2',
  'contract_3',
  'contract_4',
  'contract_5',
  'internship',
] as const;
type ActivatableStatus = (typeof ACTIVATABLE_STATUSES)[number];

export class EmploymentStepDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @Matches(/^[a-z][a-z0-9_]{0,39}$/)
  jobGrade!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title?: string;

  @ApiProperty({ enum: ACTIVATABLE_STATUSES })
  @IsIn(ACTIVATABLE_STATUSES)
  targetEmploymentStatus!: ActivatableStatus;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  costCenterId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  managerId?: string;

  @ApiProperty({ required: false, description: 'ISO 8601 yyyy-mm-dd' })
  @IsOptional()
  @IsDateString()
  probationEndDate?: string;
}

export class PayrollSetupDto {
  @ApiProperty({ minimum: 0 })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  baseSalary!: number;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  bankName!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  bankAccount!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  taxId!: string;

  @ApiProperty({ required: false, description: 'ISO 3166-1 alpha-2' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{2}$/)
  countryCode?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  ptkpStatus?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(20)
  dependents?: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  regionCode?: string;
}

@ApiTags('admin/candidates/become-employee')
@ApiBearerAuth()
@RequiresRoute('admin.candidates')
@Controller('admin/candidates')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
@Roles('hr', 'system_admin')
export class CandidateBecomeEmployeeController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Post(':id/become-employee/draft')
  @RequiresRoute('recruitment.candidate.createEmployeeDraft')
  async createDraft(@Req() req: AuthedRequest, @Param('id') id: string) {
    assertEnabled();

    return this.db.transaction(async (tx) => {
      const [candidate] = await tx.select().from(candidates).where(eq(candidates.id, id)).limit(1);
      if (!candidate) throw new NotFoundException('candidate not found');
      if (candidate.stage !== 'offer_accepted') {
        throw new ConflictException(
          `candidate stage must be 'offer_accepted' to start become-employee (got '${candidate.stage}')`,
        );
      }

      const [offer] = await tx.select().from(offers).where(eq(offers.candidateId, id)).limit(1);
      if (!offer || offer.acceptedAt === null) {
        throw new ConflictException('no accepted offer exists for this candidate');
      }

      // Idempotent: if a draft already exists for this candidate, return it.
      const [existing] = await tx
        .select()
        .from(employees)
        .where(eq(employees.candidateId, id))
        .limit(1);
      if (existing) {
        if (existing.employmentStatus !== 'draft') {
          throw new ConflictException('candidate is already linked to an employee');
        }
        return { employee: existing, created: false };
      }

      const employeeCode = `DRAFT-${id.slice(0, 8).toUpperCase()}`;
      const [draft] = await tx
        .insert(employees)
        .values({
          employeeCode,
          fullName: candidate.fullName,
          email: candidate.email,
          phone: candidate.phone,
          // Placeholder until the employment step overwrites it. Must
          // satisfy the employees.job_grade FK to job_grades.code —
          // 'associate' is a baseline grade seeded by migration 0008.
          // The "employment step has not run yet" gate in activate() reads
          // candidate_events instead of inspecting this column, so any
          // seeded grade works as a placeholder.
          jobGrade: 'associate',
          employmentStatus: 'draft',
          joinDate: new Date(offer.startDate),
          salaryCurrency: offer.salaryCurrency,
          countryCode: 'ID',
          active: false,
          candidateId: id,
        })
        .returning();
      if (!draft) throw new BadRequestException('failed to create draft employee');

      await appendCandidateEvent(tx, {
        candidateId: id,
        eventType: 'draft_created',
        actorUserId: req.user.id,
        payload: { employeeId: draft.id },
      });

      return { employee: draft, created: true };
    });
  }
}

@ApiTags('admin/employees/become-employee')
@ApiBearerAuth()
@RequiresRoute('admin.employees')
@Controller('admin/employees')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
@Roles('hr', 'system_admin')
export class EmployeeBecomeEmployeeController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CRYPTO_PROVIDER) private readonly crypto: CryptoProvider,
  ) {}

  @Patch(':id/employment')
  @RequiresRoute('recruitment.employee.captureEmployment')
  async employmentStep(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() dto: EmploymentStepDto,
  ) {
    assertEnabled();
    return this.db.transaction(async (tx) => {
      const [draft] = await tx.select().from(employees).where(eq(employees.id, id)).limit(1);
      if (!draft) throw new NotFoundException('employee not found');
      if (draft.employmentStatus !== 'draft') {
        throw new ConflictException(
          `employee is not in draft status (got '${draft.employmentStatus}')`,
        );
      }

      const [updated] = await tx
        .update(employees)
        .set({
          jobGrade: dto.jobGrade,
          title: dto.title ?? null,
          costCenterId: dto.costCenterId ?? null,
          managerId: dto.managerId ?? null,
          probationEndDate: dto.probationEndDate ? new Date(dto.probationEndDate) : null,
          updatedAt: new Date(),
        })
        .where(eq(employees.id, id))
        .returning();

      // Capture target status in a side metadata column? Use updates to
      // active=false employees only; the wizard stashes targetEmploymentStatus
      // in the candidate event payload so activate can read it.
      if (draft.candidateId) {
        await appendCandidateEvent(tx, {
          candidateId: draft.candidateId,
          eventType: 'employment_captured',
          actorUserId: req.user.id,
          payload: {
            employeeId: id,
            targetEmploymentStatus: dto.targetEmploymentStatus,
            jobGrade: dto.jobGrade,
          },
        });
      }

      return { employee: updated };
    });
  }

  @Patch(':id/payroll-setup')
  @RequiresRoute('recruitment.employee.capturePayroll')
  async payrollSetup(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() dto: PayrollSetupDto,
  ) {
    assertEnabled();

    const { ciphertext: salaryCt, keyId } = await this.crypto.encryptNumber(
      'salary',
      dto.baseSalary,
    );
    const bank = await this.crypto.encrypt('bank', dto.bankAccount);
    const tax = await this.crypto.encrypt('tax', dto.taxId);

    return this.db.transaction(async (tx) => {
      const [draft] = await tx.select().from(employees).where(eq(employees.id, id)).limit(1);
      if (!draft) throw new NotFoundException('employee not found');
      if (draft.employmentStatus !== 'draft') {
        throw new ConflictException('employee is not in draft status');
      }

      await tx
        .insert(employeePayrollProfiles)
        .values({
          employeeId: id,
          countryCode: dto.countryCode ?? draft.countryCode,
          baseSalaryEncrypted: salaryCt,
          keyId,
          ptkpStatus: dto.ptkpStatus ?? 'TK/0',
          dependents: dto.dependents ?? 0,
          regionCode: dto.regionCode ?? '',
          bankName: dto.bankName,
          bankAccountEncrypted: bank.ciphertext,
          taxIdEncrypted: tax.ciphertext,
        })
        .onConflictDoUpdate({
          target: employeePayrollProfiles.employeeId,
          set: {
            countryCode: dto.countryCode ?? draft.countryCode,
            baseSalaryEncrypted: salaryCt,
            keyId,
            ptkpStatus: dto.ptkpStatus ?? 'TK/0',
            dependents: dto.dependents ?? 0,
            regionCode: dto.regionCode ?? '',
            bankName: dto.bankName,
            bankAccountEncrypted: bank.ciphertext,
            taxIdEncrypted: tax.ciphertext,
            updatedAt: new Date(),
          },
        });

      // Mirror bank name on the employee record (used elsewhere) and stamp the
      // audit log for every encrypted field touched. salary_access_log is the
      // canonical audit table for PII writes.
      await tx
        .update(employees)
        .set({
          bankName: dto.bankName,
          bankAccountEncrypted: bank.ciphertext,
          updatedAt: new Date(),
        })
        .where(eq(employees.id, id));

      for (const fieldName of ['base_salary', 'bank_account', 'tax_id']) {
        await tx.insert(salaryAccessLog).values({
          actorId: req.user.id,
          employeeId: id,
          fieldName,
          action: 'write',
          reasonCode: 'onboarding',
        });
      }

      if (draft.candidateId) {
        await appendCandidateEvent(tx, {
          candidateId: draft.candidateId,
          eventType: 'payroll_captured',
          actorUserId: req.user.id,
          payload: { employeeId: id },
        });
      }

      return { ok: true };
    });
  }

  @Post(':id/activate')
  @RequiresRoute('recruitment.employee.activate')
  async activate(@Req() req: AuthedRequest, @Param('id') id: string) {
    assertEnabled();

    return this.db.transaction(async (tx) => {
      const [draft] = await tx.select().from(employees).where(eq(employees.id, id)).limit(1);
      if (!draft) throw new NotFoundException('employee not found');
      if (draft.employmentStatus !== 'draft') {
        throw new ConflictException('employee is not in draft status');
      }
      // Check employment FIRST (it's step 2 in the wizard, payroll is step 3).
      // Without ordering, an HR user who skipped both steps would see the
      // payroll error and not know they missed employment too. The target
      // status lives in candidate_events.employment_captured so the wizard
      // can be resumed without re-posting the choice.
      const targetStatus = await readTargetEmploymentStatus(tx, draft.candidateId, id);
      if (!targetStatus) {
        throw new StructuredHttpException({
          status: HttpStatus.CONFLICT,
          error: 'Conflict',
          message: 'employment step has not been completed',
          code: 'RECRUIT_ACTIVATE_NEEDS_EMPLOYMENT',
        });
      }

      const [profile] = await tx
        .select()
        .from(employeePayrollProfiles)
        .where(eq(employeePayrollProfiles.employeeId, id))
        .limit(1);
      if (!profile) {
        throw new StructuredHttpException({
          status: HttpStatus.CONFLICT,
          error: 'Conflict',
          message: 'payroll setup has not been completed',
          code: 'RECRUIT_ACTIVATE_NEEDS_PAYROLL',
        });
      }

      const [activated] = await tx
        .update(employees)
        .set({
          employmentStatus: targetStatus,
          active: true,
          updatedAt: new Date(),
        })
        .where(and(eq(employees.id, id), eq(employees.employmentStatus, 'draft')))
        .returning();
      if (!activated) {
        throw new ConflictException('failed to activate employee — refresh and retry');
      }

      if (draft.candidateId) {
        await tx
          .update(candidates)
          .set({ stage: 'hired', updatedAt: new Date() })
          .where(eq(candidates.id, draft.candidateId));
        await appendCandidateEvent(tx, {
          candidateId: draft.candidateId,
          eventType: 'employee_created',
          fromStage: 'offer_accepted',
          toStage: 'hired',
          actorUserId: req.user.id,
          payload: { employeeId: id, employmentStatus: targetStatus },
        });
      }

      return { employee: activated };
    });
  }
}

// Re-read the latest target employment status the HR wizard recorded for this
// employee. We rely on the candidate event log so the wizard can be resumed
// without re-posting the employment step.
async function readTargetEmploymentStatus(
  tx: Parameters<Parameters<Db['transaction']>[0]>[0],
  candidateId: string | null,
  employeeId: string,
): Promise<ActivatableStatus | null> {
  if (!candidateId) return null;
  const { candidateEvents } = await import('@/db/schema');
  const events = await tx
    .select()
    .from(candidateEvents)
    .where(eq(candidateEvents.candidateId, candidateId));
  const captured = events
    .filter((e) => e.eventType === 'employment_captured')
    .sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime())[0];
  if (!captured) return null;
  const payload = captured.payload as Record<string, unknown>;
  if (payload.employeeId !== employeeId) return null;
  const target = payload.targetEmploymentStatus;
  if (typeof target !== 'string') return null;
  return (ACTIVATABLE_STATUSES as readonly string[]).includes(target)
    ? (target as ActivatableStatus)
    : null;
}
