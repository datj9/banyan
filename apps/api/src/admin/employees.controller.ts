import {
  Controller,
  Get,
  Patch,
  Post,
  Delete,
  Param,
  Body,
  Query,
  Req,
  Res,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  Inject,
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags, ApiBearerAuth, ApiBody, ApiConsumes } from '@nestjs/swagger';
import type { Response } from 'express';
import { randomBytes, randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import {
  IsEmail,
  IsIn,
  IsISO8601,
  IsArray,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { and, asc, desc, eq, isNull, ne } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Request } from 'express';
import { DB, type Db } from '@/db/db.module';
import {
  employees,
  users,
  costCenters,
  jobGrades,
  salaryAccessLog,
  userRoles,
  refreshTokens,
  employeeDocuments,
  employeePayrollProfiles,
} from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { SalaryAuditService } from '@/payroll/audit.service';
import { auditEvent } from '@/payroll/audit-context';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles, type AppRole } from '@/hr/roles.decorator';
import { AuthService } from '@/auth/auth.service';
import type { AuthUser } from '@/auth/auth.service';
import {
  encryptEmployeePii,
  decryptEmployeePii,
  type EmployeePiiPlaintextKey,
} from '@/auth/auth.service';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';
import { validateUpload } from '@/common/upload/validate-upload';
import { CRYPTO_PROVIDER, type CryptoProvider } from '@/crypto/crypto.port';
import { resolveEmailCollision } from './create-account.logic';

interface AuthedRequest extends Request {
  user: AuthUser;
}

class EmployeeDocumentUploadDto {
  @IsOptional()
  @IsIn(['contract', 'id_document', 'certificate', 'other'])
  kind?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

const EMPLOYMENT_STATUSES = [
  'permanent',
  'probation',
  'contract_1',
  'contract_2',
  'contract_3',
  'contract_4',
  'contract_5',
  'internship',
] as const;
type EmploymentStatus = (typeof EMPLOYMENT_STATUSES)[number];

class UpdateEmployeeDto {
  @IsOptional()
  @IsString()
  @Length(1, 200)
  fullName?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  // Allow null (clear) or a phone string. Loose format — just trim/length-cap.
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @Length(1, 40)
  @Matches(/^[+\-()\d\s.]+$/, { message: 'phone may only contain digits, spaces, +, -, (, ), .' })
  phone?: string | null;

  @IsOptional()
  @IsString()
  @Length(1, 64)
  jobGrade?: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @Length(1, 120)
  title?: string | null;

  @IsOptional()
  @IsIn(EMPLOYMENT_STATUSES)
  employmentStatus?: EmploymentStatus;

  // Allow null (clear) or a UUID.
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  costCenterId?: string | null;

  // Already supported. Allow null (clear the manager) or a UUID.
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  managerId?: string | null;

  @IsOptional()
  @IsISO8601()
  joinDate?: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsISO8601()
  separationDate?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsISO8601()
  probationEndDate?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @Length(1, 120)
  bankName?: string | null;

  @IsOptional()
  @IsString()
  @Length(2, 8)
  countryCode?: string;

  // Extended profile fields
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsIn(['M', 'F'])
  gender?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  dateOfBirth?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  placeOfBirth?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  hometown?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  religion?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  lastEducation?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  idCardAddress?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  residentialAddress?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  bankAccountHolderName?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsIn(['gross', 'net'])
  salaryBasis?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  bpjsKesehatanNo?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  bpjsKetenagakerjaanNo?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  emergencyContactName?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  emergencyContactNumber?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  emergencyContactRelation?: string | null;
}

const ASSIGNABLE_ADDITIONAL_ROLES: AppRole[] = ['manager', 'director', 'finance', 'interviewer'];

class UpdateAdditionalRolesDto {
  @IsArray()
  @IsIn(ASSIGNABLE_ADDITIONAL_ROLES, { each: true })
  roles!: AppRole[];
}

class CreateAccountDto {
  @IsOptional()
  @IsEmail()
  email?: string;
}

const VALID_DOC_KINDS = ['contract', 'id_document', 'certificate', 'other'] as const;
type DocumentKind = (typeof VALID_DOC_KINDS)[number];

function normalizeDocumentKind(kind?: string): DocumentKind {
  if (kind && VALID_DOC_KINDS.indexOf(kind as DocumentKind) !== -1) {
    return kind as DocumentKind;
  }
  return 'contract';
}

const EMPLOYEE_DOC_ALLOWED_TYPES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'image/jpeg',
  'image/png',
]);
const EMPLOYEE_DOC_MAX_SIZE = 20 * 1024 * 1024; // 20 MB

const DOC_INLINE_SAFE = new Set(['image/jpeg', 'image/png', 'application/pdf']);

function docDisposition(contentType: string, filename: string): string {
  const safe = filename.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
  return DOC_INLINE_SAFE.has(contentType)
    ? `inline; filename="${safe}"`
    : `attachment; filename="${safe}"`;
}

function employeeDocS3(): S3Client {
  return new S3Client({
    endpoint: process.env.S3_ENDPOINT,
    region: process.env.S3_REGION ?? 'us-east-1',
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY ?? '',
      secretAccessKey: process.env.S3_SECRET_KEY ?? '',
    },
    forcePathStyle: true,
  });
}

@ApiTags('admin/employees')
@ApiBearerAuth()
@RequiresRoute('admin.employees')
@Controller('admin/employees')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
export class AdminEmployeesController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CRYPTO_PROVIDER) private readonly crypto: CryptoProvider,
    private readonly auth: AuthService,
    private readonly audit: SalaryAuditService,
  ) {}

  @Get()
  @Roles('hr', 'system_admin')
  async list(@Req() req: AuthedRequest, @Query('active') activeFilter?: string) {
    const manager = alias(employees, 'manager');

    const rows = await this.db
      .select({
        id: employees.id,
        employeeCode: employees.employeeCode,
        fullName: employees.fullName,
        email: employees.email,
        phone: employees.phone,
        jobGrade: employees.jobGrade,
        title: employees.title,
        employmentStatus: employees.employmentStatus,
        costCenterId: employees.costCenterId,
        costCenterName: costCenters.name,
        managerId: employees.managerId,
        managerName: manager.fullName,
        joinDate: employees.joinDate,
        separationDate: employees.separationDate,
        probationEndDate: employees.probationEndDate,
        bankName: employees.bankName,
        countryCode: employees.countryCode,
        active: employees.active,
        loginEmail: users.email,
        role: users.role,
        gender: employees.gender,
        placeOfBirth: employees.placeOfBirth,
        hometown: employees.hometown,
        lastEducation: employees.lastEducation,
        salaryBasis: employees.salaryBasis,
        // PII at rest (HR-42): select ciphertext + the row key, decrypt below.
        piiKeyId: employees.piiKeyId,
        dobEncrypted: employees.dobEncrypted,
        religionEncrypted: employees.religionEncrypted,
        idCardAddressEncrypted: employees.idCardAddressEncrypted,
        residentialAddressEncrypted: employees.residentialAddressEncrypted,
        bankAccountHolderNameEncrypted: employees.bankAccountHolderNameEncrypted,
        bpjsKesehatanNoEncrypted: employees.bpjsKesehatanNoEncrypted,
        bpjsKetenagakerjaanNoEncrypted: employees.bpjsKetenagakerjaanNoEncrypted,
        emergencyContactNameEncrypted: employees.emergencyContactNameEncrypted,
        emergencyContactNumberEncrypted: employees.emergencyContactNumberEncrypted,
        emergencyContactRelationEncrypted: employees.emergencyContactRelationEncrypted,
      })
      .from(employees)
      .leftJoin(costCenters, eq(employees.costCenterId, costCenters.id))
      .leftJoin(manager, eq(employees.managerId, manager.id))
      .leftJoin(users, eq(users.employeeId, employees.id))
      .orderBy(asc(employees.fullName));

    const filtered =
      activeFilter === 'true'
        ? rows.filter((r) => r.active)
        : activeFilter === 'false'
          ? rows.filter((r) => !r.active)
          : rows.filter((r) => r.employmentStatus !== 'draft');

    const rolesRows = await this.db
      .select({ employeeId: users.employeeId, role: userRoles.role })
      .from(userRoles)
      .innerJoin(users, eq(users.id, userRoles.userId));
    const rolesByEmployee = new Map<string, AppRole[]>();
    for (const row of rolesRows) {
      if (!row.employeeId) continue;
      const list = rolesByEmployee.get(row.employeeId) ?? [];
      list.push(row.role);
      rolesByEmployee.set(row.employeeId, list);
    }

    // Fail-closed: a bulk PII roster read (DOB, addresses, BPJS, emergency
    // contacts for every employee) is logged before any data is returned.
    await this.audit.record(
      auditEvent(req, {
        employeeId: '*',
        category: 'pii_address',
        fieldName: 'employee_roster',
        action: 'read',
        reasonCode: 'admin_employee_roster',
      }),
    );

    // Decrypt PII at rest (HR-42) per row before returning. decryptEmployeePii
    // hydrates the plaintext PII keys (dateOfBirth, religion, addresses, BPJS,
    // emergency contacts) and strips the ciphertext columns + piiKeyId so no
    // encrypted blob ever reaches the client.
    const decrypted = await Promise.all(
      filtered.map(async (employee) => ({
        ...(await decryptEmployeePii(this.crypto, employee)),
        additionalRoles: rolesByEmployee.get(employee.id) ?? [],
      })),
    );

    return { employees: decrypted };
  }

  @Patch(':id/additional-roles')
  @Roles('hr', 'system_admin')
  async updateAdditionalRoles(
    @Param('id') employeeId: string,
    @Body() dto: UpdateAdditionalRolesDto,
    @Req() req: AuthedRequest,
  ) {
    const [employeeRow] = await this.db
      .select({ id: employees.id })
      .from(employees)
      .where(eq(employees.id, employeeId))
      .limit(1);
    if (!employeeRow) throw new NotFoundException('Employee not found');

    const [userRow] = await this.db
      .select({ id: users.id, role: users.role })
      .from(users)
      .where(eq(users.employeeId, employeeId))
      .limit(1);
    if (!userRow)
      throw new BadRequestException(
        'This employee does not have a user account. Invite them first before assigning additional roles.',
      );

    const requested = Array.from(new Set(dto.roles)).filter((role) => role !== userRow.role);
    await this.db.transaction(async (tx) => {
      await tx.delete(userRoles).where(eq(userRoles.userId, userRow.id));
      if (requested.length > 0) {
        await tx
          .insert(userRoles)
          .values(requested.map((role) => ({ userId: userRow.id, role, createdBy: req.user.id })));
      }
    });

    return { additionalRoles: requested };
  }

  @Patch(':id')
  @Roles('hr', 'system_admin')
  async update(@Param('id') id: string, @Body() dto: UpdateEmployeeDto, @Req() req: AuthedRequest) {
    const [target] = await this.db
      .select({ id: employees.id, email: employees.email })
      .from(employees)
      .where(eq(employees.id, id))
      .limit(1);
    if (!target) throw new NotFoundException('Employee not found');

    // Fail-closed: an admin PII write is logged before the mutation runs.
    await this.audit.record(
      auditEvent(req, {
        employeeId: id,
        category: 'pii_address',
        fieldName: 'employee_pii',
        action: 'write',
        reasonCode: 'admin_employee_pii_update',
      }),
    );

    // Validate FK + cycle constraints up front so we don't open a tx for nothing.
    if (dto.managerId !== undefined) {
      if (dto.managerId === id) {
        throw new BadRequestException('An employee cannot report to themselves');
      }
      if (dto.managerId !== null) {
        const [mgr] = await this.db
          .select({ id: employees.id })
          .from(employees)
          .where(eq(employees.id, dto.managerId))
          .limit(1);
        if (!mgr) throw new BadRequestException('Manager employee not found');
        await this.assertNoCycle(id, dto.managerId);
      }
    }

    if (dto.costCenterId !== undefined && dto.costCenterId !== null) {
      const [cc] = await this.db
        .select({ id: costCenters.id })
        .from(costCenters)
        .where(eq(costCenters.id, dto.costCenterId))
        .limit(1);
      if (!cc) throw new BadRequestException('Cost center not found');
    }

    if (dto.jobGrade !== undefined) {
      const [g] = await this.db
        .select({ code: jobGrades.code })
        .from(jobGrades)
        .where(eq(jobGrades.code, dto.jobGrade))
        .limit(1);
      if (!g) throw new BadRequestException('Job grade not found');
    }

    const normalizedEmail = dto.email !== undefined ? dto.email.trim().toLowerCase() : undefined;
    if (normalizedEmail !== undefined && normalizedEmail !== target.email) {
      // Uniqueness check across both tables — DB also enforces, but this gives a clean 409.
      const [emailEmp] = await this.db
        .select({ id: employees.id })
        .from(employees)
        .where(and(eq(employees.email, normalizedEmail), ne(employees.id, id)))
        .limit(1);
      if (emailEmp) throw new ConflictException('Email already used by another employee');

      const [emailUser] = await this.db
        .select({ id: users.id, employeeId: users.employeeId })
        .from(users)
        .where(eq(users.email, normalizedEmail))
        .limit(1);
      if (emailUser && emailUser.employeeId !== id) {
        throw new ConflictException('Email already used by another user account');
      }
    }

    const empPatch: Record<string, unknown> = { updatedAt: new Date() };
    if (dto.fullName !== undefined) empPatch['fullName'] = dto.fullName.trim();
    if (normalizedEmail !== undefined) empPatch['email'] = normalizedEmail;
    if (dto.phone !== undefined) empPatch['phone'] = dto.phone === null ? null : dto.phone.trim();
    if (dto.jobGrade !== undefined) empPatch['jobGrade'] = dto.jobGrade;
    if (dto.title !== undefined) {
      empPatch['title'] = dto.title === null ? null : dto.title.trim();
    }
    if (dto.employmentStatus !== undefined) empPatch['employmentStatus'] = dto.employmentStatus;
    if (dto.costCenterId !== undefined) empPatch['costCenterId'] = dto.costCenterId;
    if (dto.managerId !== undefined) empPatch['managerId'] = dto.managerId;
    if (dto.joinDate !== undefined) empPatch['joinDate'] = new Date(dto.joinDate);
    if (dto.separationDate !== undefined) {
      empPatch['separationDate'] =
        dto.separationDate === null ? null : new Date(dto.separationDate);
    }
    if (dto.probationEndDate !== undefined) {
      empPatch['probationEndDate'] =
        dto.probationEndDate === null ? null : new Date(dto.probationEndDate);
    }
    if (dto.bankName !== undefined) {
      empPatch['bankName'] = dto.bankName === null ? null : dto.bankName.trim();
    }
    if (dto.countryCode !== undefined) empPatch['countryCode'] = dto.countryCode.toUpperCase();
    if (dto.gender !== undefined) empPatch['gender'] = dto.gender ?? null;
    if (dto.placeOfBirth !== undefined) empPatch['placeOfBirth'] = dto.placeOfBirth ?? null;
    if (dto.hometown !== undefined) empPatch['hometown'] = dto.hometown ?? null;
    if (dto.lastEducation !== undefined) empPatch['lastEducation'] = dto.lastEducation ?? null;
    if (dto.salaryBasis !== undefined) empPatch['salaryBasis'] = dto.salaryBasis ?? null;

    // Encrypt PII fields at rest (HR-42). Only fields the DTO actually sent are
    // touched; the helper nulls each plaintext column and stamps piiKeyId. We
    // must NOT overwrite an existing row's piiKeyId with null when this PATCH
    // carries no PII, so the keyId only merges in when a field was encrypted.
    const piiSource: Partial<Record<EmployeePiiPlaintextKey, string | null>> = {};
    if (dto.dateOfBirth !== undefined) piiSource.dateOfBirth = dto.dateOfBirth ?? null;
    if (dto.religion !== undefined) piiSource.religion = dto.religion ?? null;
    if (dto.idCardAddress !== undefined) piiSource.idCardAddress = dto.idCardAddress ?? null;
    if (dto.residentialAddress !== undefined)
      piiSource.residentialAddress = dto.residentialAddress ?? null;
    if (dto.bankAccountHolderName !== undefined)
      piiSource.bankAccountHolderName = dto.bankAccountHolderName ?? null;
    if (dto.bpjsKesehatanNo !== undefined) piiSource.bpjsKesehatanNo = dto.bpjsKesehatanNo ?? null;
    if (dto.bpjsKetenagakerjaanNo !== undefined)
      piiSource.bpjsKetenagakerjaanNo = dto.bpjsKetenagakerjaanNo ?? null;
    if (dto.emergencyContactName !== undefined)
      piiSource.emergencyContactName = dto.emergencyContactName ?? null;
    if (dto.emergencyContactNumber !== undefined)
      piiSource.emergencyContactNumber = dto.emergencyContactNumber ?? null;
    if (dto.emergencyContactRelation !== undefined)
      piiSource.emergencyContactRelation = dto.emergencyContactRelation ?? null;
    Object.assign(empPatch, await encryptEmployeePii(this.crypto, piiSource));

    // Same tx so a failure on users.email leaves employees.email unchanged.
    await this.db.transaction(async (tx) => {
      await tx.update(employees).set(empPatch).where(eq(employees.id, id));

      if (normalizedEmail !== undefined && normalizedEmail !== target.email) {
        await tx
          .update(users)
          .set({ email: normalizedEmail, updatedAt: new Date() })
          .where(eq(users.employeeId, id));
      }
    });

    return { ok: true };
  }

  @Post(':id/deactivate-user')
  @Roles('hr', 'system_admin')
  async deactivateUser(@Param('id') employeeId: string, @Req() req: AuthedRequest) {
    const now = new Date();

    await this.db.transaction(async (tx) => {
      const [target] = await tx
        .select({
          employeeId: employees.id,
          userId: users.id,
        })
        .from(employees)
        .leftJoin(users, eq(users.employeeId, employees.id))
        .where(eq(employees.id, employeeId))
        .limit(1);

      if (!target) throw new NotFoundException('Employee not found');
      if (target.userId === req.user.id) {
        throw new BadRequestException('Cannot deactivate your own user account');
      }

      await tx
        .update(employees)
        .set({ active: false, updatedAt: now })
        .where(eq(employees.id, employeeId));

      if (target.userId) {
        await tx
          .update(refreshTokens)
          .set({ revokedAt: now })
          .where(and(eq(refreshTokens.userId, target.userId), isNull(refreshTokens.revokedAt)));
      }

      await tx.insert(salaryAccessLog).values({
        actorId: req.user.id,
        employeeId,
        fieldName: 'user_deactivated',
        action: 'write',
        reasonCode: 'admin_deactivate_user',
        ip: req.ip?.slice(0, 64),
      });
    });

    return { ok: true };
  }

  @Post(':id/create-account')
  @Roles('hr', 'system_admin')
  async createAccount(
    @Param('id') employeeId: string,
    @Body() dto: CreateAccountDto,
    @Req() req: AuthedRequest,
  ) {
    // 1. Employee must exist
    const [emp] = await this.db
      .select({ id: employees.id, email: employees.email, countryCode: employees.countryCode })
      .from(employees)
      .where(eq(employees.id, employeeId))
      .limit(1);
    if (!emp) throw new NotFoundException('Employee not found');

    // 2. Must not already have an account
    const [existing] = await this.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.employeeId, employeeId))
      .limit(1);
    if (existing) throw new ConflictException('This employee already has a login account');

    // 3. Resolve & classify email collision
    const loginEmail = (dto.email?.trim() ?? emp.email).toLowerCase();
    const [collision] = await this.db
      .select({ id: users.id, employeeId: users.employeeId })
      .from(users)
      .where(eq(users.email, loginEmail))
      .limit(1);

    const plan = resolveEmailCollision(collision);
    if (plan.kind === 'conflict') {
      throw new ConflictException('Email already used by another account');
    }

    // 4. Generate password
    const temporaryPassword = randomBytes(12).toString('base64url');
    const passwordHash = await argon2.hash(temporaryPassword, { type: argon2.argon2id });

    // 5. Create or adopt user + payroll profile + audit in tx
    await this.db.transaction(async (tx) => {
      if (plan.kind === 'adopt') {
        // Orphan with matching email — link it to this employee and reset password.
        await tx.update(users).set({ employeeId, passwordHash }).where(eq(users.id, plan.userId));
      } else {
        const [userRow] = await tx
          .insert(users)
          .values({ email: loginEmail, passwordHash, role: 'employee' as const, employeeId })
          .returning({ id: users.id });
        if (!userRow) throw new Error('Failed to create user');
      }

      // Bootstrap empty payroll profile if not already present
      const [existingProfile] = await tx
        .select({ employeeId: employeePayrollProfiles.employeeId })
        .from(employeePayrollProfiles)
        .where(eq(employeePayrollProfiles.employeeId, employeeId))
        .limit(1);
      if (!existingProfile) {
        const { ciphertext, keyId } = await this.crypto.encryptNumber('salary', 0);
        await tx.insert(employeePayrollProfiles).values({
          employeeId,
          countryCode: emp.countryCode ?? 'ID',
          baseSalaryEncrypted: ciphertext,
          keyId,
        });
      }

      // Audit
      await tx.insert(salaryAccessLog).values({
        actorId: req.user.id,
        employeeId,
        fieldName: 'account_created',
        action: 'write',
        reasonCode: plan.kind === 'adopt' ? 'admin_adopt_account' : 'admin_create_account',
        ip: req.ip?.slice(0, 64),
      });
    });

    return { email: loginEmail, temporaryPassword };
  }

  @Post(':id/reset-password')
  @Roles('hr', 'system_admin')
  async resetPassword(@Param('id') employeeId: string, @Req() req: AuthedRequest) {
    const [userRow] = await this.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.employeeId, employeeId))
      .limit(1);
    if (!userRow) throw new NotFoundException('Employee has no user account');

    const temporaryPassword = await this.auth.resetPassword(userRow.id, req.user.id);

    // Audit log outside the password-reset transaction is acceptable here:
    // the password is already reset, so logging failure is a minor gap — not
    // a data-integrity risk. Reusing salaryAccessLog keeps milestone 1 simple.
    await this.db.insert(salaryAccessLog).values({
      actorId: req.user.id,
      employeeId,
      fieldName: 'password_reset',
      action: 'write',
      reasonCode: 'admin_reset',
      ip: req.ip?.slice(0, 64),
    });

    return { temporaryPassword };
  }

  @Get(':id/documents')
  @Roles('hr', 'system_admin')
  async listDocuments(@Param('id') employeeId: string, @Req() req: AuthedRequest) {
    await this.ensureEmployeeExists(employeeId);

    // Fail-closed: a read of an employee's document set (KTP/national-id scans,
    // contracts) is logged before the listing is returned.
    await this.audit.record(
      auditEvent(req, {
        employeeId,
        category: 'pii_document',
        fieldName: 'employee_document',
        action: 'read',
        reasonCode: 'employee_documents_list',
      }),
    );

    const documents = await this.db
      .select()
      .from(employeeDocuments)
      .where(eq(employeeDocuments.employeeId, employeeId))
      .orderBy(desc(employeeDocuments.uploadedAt));
    return { documents };
  }

  @Post(':id/documents')
  @Roles('hr', 'system_admin')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: EMPLOYEE_DOC_MAX_SIZE } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
        kind: { type: 'string', enum: ['contract', 'id_document', 'certificate', 'other'] },
        notes: { type: 'string' },
      },
      required: ['file'],
    },
  })
  async uploadDocument(
    @Req() req: AuthedRequest,
    @Param('id') employeeId: string,
    @UploadedFile() file: Express.Multer.File,
    @Body() dto: EmployeeDocumentUploadDto,
  ) {
    if (!file) throw new BadRequestException('file required');
    await this.ensureEmployeeExists(employeeId);

    const documentKind = normalizeDocumentKind(dto.kind);
    const mime = await validateUpload(file.buffer, EMPLOYEE_DOC_ALLOWED_TYPES, {
      code: 'UPLOAD_MIME_INVALID',
      field: 'file',
    });

    const bucket = process.env.S3_BUCKET ?? 'hr-receipts';
    const fileId = randomUUID();
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
    const key = `employees/${employeeId}/documents/${fileId}-${safeName}`;

    await employeeDocS3().send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: file.buffer,
        ContentType: mime,
      }),
    );

    const [document] = await this.db
      .insert(employeeDocuments)
      .values({
        employeeId,
        uploadedByUserId: req.user.id,
        kind: documentKind,
        s3Bucket: bucket,
        s3Key: key,
        originalName: safeName,
        contentType: mime,
        sizeBytes: file.size,
        notes: dto.notes?.trim() || null,
      })
      .returning();

    if (!document) throw new BadRequestException('failed to create document');
    return { document };
  }

  @Get(':id/documents/:documentId/download')
  @Roles('hr', 'system_admin')
  async downloadDocument(
    @Param('id') employeeId: string,
    @Param('documentId') documentId: string,
    @Res() res: Response,
    @Req() req: AuthedRequest,
  ) {
    const row = await this.findEmployeeDocument(employeeId, documentId);

    // Fail-closed: a document download (KTP/national-id scan, contract) is
    // logged before any bytes are streamed to the client.
    await this.audit.record(
      auditEvent(req, {
        employeeId,
        category: 'pii_document',
        fieldName: 'employee_document',
        action: 'read',
        reasonCode: 'employee_document_download',
      }),
    );

    const obj = await employeeDocS3().send(
      new GetObjectCommand({ Bucket: row.s3Bucket, Key: row.s3Key }),
    );
    res.setHeader('Content-Type', row.contentType);
    res.setHeader('Content-Disposition', docDisposition(row.contentType, row.originalName));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (obj.ContentLength) res.setHeader('Content-Length', String(obj.ContentLength));
    if (obj.Body) {
      (obj.Body as NodeJS.ReadableStream).pipe(res);
    } else {
      res.end();
    }
  }

  @Delete(':id/documents/:documentId')
  @Roles('hr', 'system_admin')
  async deleteDocument(@Param('id') employeeId: string, @Param('documentId') documentId: string) {
    const row = await this.findEmployeeDocument(employeeId, documentId);
    await employeeDocS3().send(new DeleteObjectCommand({ Bucket: row.s3Bucket, Key: row.s3Key }));
    await this.db.delete(employeeDocuments).where(eq(employeeDocuments.id, documentId));
    return { ok: true };
  }

  private async ensureEmployeeExists(employeeId: string): Promise<void> {
    const [employee] = await this.db
      .select({ id: employees.id })
      .from(employees)
      .where(eq(employees.id, employeeId))
      .limit(1);
    if (!employee) throw new NotFoundException('Employee not found');
  }

  private async findEmployeeDocument(employeeId: string, documentId: string) {
    const [row] = await this.db
      .select()
      .from(employeeDocuments)
      .where(eq(employeeDocuments.id, documentId))
      .limit(1);
    if (!row || row.employeeId !== employeeId) throw new NotFoundException('document not found');
    return row;
  }

  /**
   * Reject the assignment if `id` already appears in `managerId`'s manager
   * chain — that would create a cycle (e.g. A reports to B, then B is set to
   * report to A). Walks at most MAX_DEPTH hops to bound the work.
   */
  private async assertNoCycle(id: string, managerId: string): Promise<void> {
    const MAX_DEPTH = 32;
    let cursor: string | null = managerId;
    for (let i = 0; i < MAX_DEPTH && cursor; i++) {
      if (cursor === id) {
        throw new BadRequestException('Cannot assign — that would create a reporting cycle');
      }
      const [next] = await this.db
        .select({ managerId: employees.managerId })
        .from(employees)
        .where(eq(employees.id, cursor))
        .limit(1);
      cursor = next?.managerId ?? null;
    }
  }
}
