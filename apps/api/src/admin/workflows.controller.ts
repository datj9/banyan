import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  Inject,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiProperty } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsInt,
  IsBoolean,
  IsIn,
  IsArray,
  ValidateNested,
  ArrayMinSize,
  ArrayMaxSize,
  Min,
  Max,
  MaxLength,
  IsUUID,
} from 'class-validator';
import { Type } from 'class-transformer';
import { asc, desc, eq, inArray } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { workflowTemplates, workflowSteps, employees, users } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { WorkflowService } from '@/workflow/workflow.service';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';
import { PRD_CLAIM_CATEGORIES } from '@/seed';

// Canonical slug pattern for leave types (matches CreateLeaveDto / leave-policy validation).
const LEAVE_TYPE_SLUG_RX = /^[a-z0-9_]{2,40}$/;

const REQUEST_TYPES = ['reimbursement', 'leave', 'travel', 'overtime', 'personal_data'] as const;
// `role` is intentionally removed: with multiple HRs/managers/directors in an org
// the engine had to guess one (first-by-createdAt), which is unsafe. Existing
// role-typed steps still resolve via workflow.service for in-flight instances.
const APPROVER_TYPES = [
  'direct_manager',
  'manager_of_manager',
  'specific_user',
  'job_grade_at_least',
] as const;

export class StepDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  @Max(50)
  stepOrder!: number;
  @ApiProperty()
  @IsString()
  @MaxLength(80)
  name!: string;
  @ApiProperty({ enum: APPROVER_TYPES })
  @IsIn(APPROVER_TYPES as unknown as string[])
  approverType!: (typeof APPROVER_TYPES)[number];
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  approverValue?: string;
  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(720)
  slaHours?: number;
}

export class TemplateCreateDto {
  @ApiProperty({ enum: REQUEST_TYPES })
  @IsIn(REQUEST_TYPES as unknown as string[])
  requestType!: (typeof REQUEST_TYPES)[number];
  @ApiProperty()
  @IsString()
  @MaxLength(120)
  name!: string;
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  conditions?: string;
  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000)
  priority?: number;
  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  fallbackApproverUserId?: string;
  @ApiProperty({ type: [StepDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => StepDto)
  steps!: StepDto[];
}

export class TemplatePatchDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  conditions?: string;
  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000)
  priority?: number;
  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
  @ApiProperty({ required: false, nullable: true })
  @IsOptional()
  @IsUUID()
  fallbackApproverUserId?: string | null;
  @ApiProperty({ type: [StepDto], required: false })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => StepDto)
  steps?: StepDto[];
}

export class ReassignDto {
  @ApiProperty()
  @IsUUID()
  approverUserId!: string;
}

@ApiTags('admin/workflows')
@ApiBearerAuth()
@RequiresRoute('admin.workflows')
@Controller('admin/workflows')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
@Roles('hr', 'director', 'system_admin')
export class WorkflowsController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly wf: WorkflowService,
  ) {}

  // List of users that can serve as approvers — used by the workflow editor
  // to populate dropdowns for approverType=specific_user, fallback approver,
  // and manual reassignment.
  @Get('candidates/users')
  async approverCandidates() {
    const rows = await this.db
      .select({
        id: users.id,
        email: users.email,
        role: users.role,
        employeeId: users.employeeId,
      })
      .from(users)
      .orderBy(asc(users.email));
    const empIds = rows.map((r) => r.employeeId).filter((x): x is string => !!x);
    const empRows =
      empIds.length === 0
        ? []
        : await this.db
            .select({
              id: employees.id,
              fullName: employees.fullName,
              active: employees.active,
            })
            .from(employees)
            .where(inArray(employees.id, empIds));
    const empById = new Map(empRows.map((e) => [e.id, e]));
    return {
      users: rows
        .filter((r) => {
          if (!r.employeeId) return true;
          const emp = empById.get(r.employeeId);
          return emp ? emp.active : true;
        })
        .map((r) => ({
          id: r.id,
          email: r.email,
          role: r.role,
          fullName: r.employeeId ? (empById.get(r.employeeId)?.fullName ?? null) : null,
        })),
    };
  }

  @Get('instances/unassigned')
  async unassigned() {
    const rows = await this.wf.unassignedInstances();
    return { instances: rows };
  }

  @Get('instances/escalated')
  async escalated() {
    const rows = await this.wf.escalatedInstances();
    return { instances: rows };
  }

  @Post('instances/:id/reassign')
  async reassign(@Param('id') id: string, @Body() dto: ReassignDto) {
    return this.wf.reassignApprover(id, dto.approverUserId);
  }

  @Get()
  async list(@Query('requestType') requestType?: string) {
    const rows = requestType
      ? await this.db
          .select()
          .from(workflowTemplates)
          .where(eq(workflowTemplates.requestType, requestType))
          .orderBy(desc(workflowTemplates.priority), asc(workflowTemplates.name))
      : await this.db
          .select()
          .from(workflowTemplates)
          .orderBy(asc(workflowTemplates.requestType), desc(workflowTemplates.priority));
    return { templates: rows };
  }

  @Get(':id')
  async detail(@Param('id') id: string) {
    const [template] = await this.db
      .select()
      .from(workflowTemplates)
      .where(eq(workflowTemplates.id, id))
      .limit(1);
    if (!template) throw new NotFoundException();
    const steps = await this.db
      .select()
      .from(workflowSteps)
      .where(eq(workflowSteps.templateId, id))
      .orderBy(asc(workflowSteps.stepOrder));
    return { template, steps };
  }

  @Post()
  async create(@Body() dto: TemplateCreateDto) {
    this.validateConditions(dto.conditions, dto.requestType);
    await this.validateSteps(dto.steps);
    return this.db.transaction(async (tx) => {
      const [template] = await tx
        .insert(workflowTemplates)
        .values({
          requestType: dto.requestType,
          name: dto.name,
          conditions: dto.conditions,
          priority: dto.priority ?? 0,
          active: dto.active ?? true,
          fallbackApproverUserId: dto.fallbackApproverUserId,
        })
        .returning();
      if (!template) throw new Error('insert failed');
      await tx.insert(workflowSteps).values(
        dto.steps.map((s) => ({
          templateId: template.id,
          stepOrder: s.stepOrder,
          name: s.name,
          approverType: s.approverType,
          approverValue: s.approverValue,
          slaHours: s.slaHours,
        })),
      );
      const steps = await tx
        .select()
        .from(workflowSteps)
        .where(eq(workflowSteps.templateId, template.id))
        .orderBy(asc(workflowSteps.stepOrder));
      return { template, steps };
    });
  }

  @Patch(':id')
  async patch(@Param('id') id: string, @Body() dto: TemplatePatchDto) {
    if (dto.conditions !== undefined) {
      const [template] = await this.db
        .select({ requestType: workflowTemplates.requestType })
        .from(workflowTemplates)
        .where(eq(workflowTemplates.id, id))
        .limit(1);
      if (!template) throw new NotFoundException();
      this.validateConditions(dto.conditions, template.requestType);
    }
    if (dto.steps) await this.validateSteps(dto.steps);
    return this.db.transaction(async (tx) => {
      const { steps, fallbackApproverUserId, ...scalar } = dto;
      const updates: Record<string, unknown> = { ...scalar };
      if (fallbackApproverUserId !== undefined) {
        updates.fallbackApproverUserId = fallbackApproverUserId || null;
      }
      if (Object.keys(updates).length > 0) {
        await tx
          .update(workflowTemplates)
          .set({ ...updates, updatedAt: new Date() })
          .where(eq(workflowTemplates.id, id));
      }
      if (steps) {
        await tx.delete(workflowSteps).where(eq(workflowSteps.templateId, id));
        await tx.insert(workflowSteps).values(
          steps.map((s) => ({
            templateId: id,
            stepOrder: s.stepOrder,
            name: s.name,
            approverType: s.approverType,
            approverValue: s.approverValue,
            slaHours: s.slaHours,
          })),
        );
      }
      const [template] = await tx
        .select()
        .from(workflowTemplates)
        .where(eq(workflowTemplates.id, id))
        .limit(1);
      if (!template) throw new NotFoundException();
      const rows = await tx
        .select()
        .from(workflowSteps)
        .where(eq(workflowSteps.templateId, id))
        .orderBy(asc(workflowSteps.stepOrder));
      return { template, steps: rows };
    });
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    const [row] = await this.db
      .update(workflowTemplates)
      .set({ active: false, updatedAt: new Date() })
      .where(eq(workflowTemplates.id, id))
      .returning();
    if (!row) throw new NotFoundException();
    return { template: row };
  }

  /**
   * Per-step semantic validation. Class-validator only checks the shape; this
   * checks the relationship between approverType and approverValue so a
   * misconfigured template never makes it to the workflow engine (where a
   * non-UUID stored as approverValue for `specific_user` blew up the runtime
   * when transitioning to that step).
   */
  private async validateSteps(steps: readonly StepDto[]): Promise<void> {
    const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    for (const s of steps) {
      switch (s.approverType) {
        case 'specific_user':
          if (!s.approverValue || !UUID_RX.test(s.approverValue)) {
            throw new BadRequestException(
              `Step "${s.name}" — pick a user from the dropdown (got "${s.approverValue ?? ''}")`,
            );
          }
          break;
        case 'job_grade_at_least':
          if (!s.approverValue) {
            throw new BadRequestException(`Step "${s.name}" — pick a job grade`);
          }
          break;
        // direct_manager / manager_of_manager don't need a value.
      }
    }
  }

  /**
   * Validates the conditions JSON object, ensuring both structural validity and
   * value-level correctness for all supported condition keys. This guards against
   * silent mismatches at workflow-engine matching time (e.g. number vs. string
   * for countryCode, non-positive numbers for amountIdr, unknown enums).
   */
  private validateConditions(conditions: string | undefined, _requestType: string): void {
    if (!conditions) return;
    let obj: unknown;
    try {
      obj = JSON.parse(conditions);
    } catch {
      throw new BadRequestException('conditions must be valid JSON');
    }
    if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) {
      throw new BadRequestException('conditions must be a JSON object');
    }

    const knownCategories = new Set(PRD_CLAIM_CATEGORIES.map((c) => c.code));

    for (const [key, rawValue] of Object.entries(obj as Record<string, unknown>)) {
      // ── countryCode_eq ─────────────────────────────────────────────────────
      if (key === 'countryCode_eq') {
        if (typeof rawValue !== 'string') {
          throw new BadRequestException(
            'conditions.countryCode_eq must be a 2-letter uppercase ISO 3166-1 alpha-2 code',
          );
        }
        if (!/^[A-Z]{2}$/.test(rawValue)) {
          throw new BadRequestException(
            'conditions.countryCode_eq must be a 2-letter uppercase ISO 3166-1 alpha-2 code',
          );
        }
        continue;
      }

      // ── amountIdr_eq / amountIdr_gt / amountIdr_lt / amountIdr_gte / amountIdr_lte ──
      if (
        key === 'amountIdr_eq' ||
        key === 'amountIdr_gt' ||
        key === 'amountIdr_lt' ||
        key === 'amountIdr_gte' ||
        key === 'amountIdr_lte'
      ) {
        if (typeof rawValue !== 'number' || !Number.isFinite(rawValue)) {
          throw new BadRequestException(`conditions.${key} must be a finite number`);
        }
        if (rawValue <= 0) {
          throw new BadRequestException(`conditions.${key} must be a positive number`);
        }
        continue;
      }

      // ── days_eq / days_gt / days_lt / days_gte / days_lte ─────────────────
      if (
        key === 'days_eq' ||
        key === 'days_gt' ||
        key === 'days_lt' ||
        key === 'days_gte' ||
        key === 'days_lte'
      ) {
        if (typeof rawValue !== 'number' || !Number.isFinite(rawValue)) {
          throw new BadRequestException(`conditions.${key} must be a finite number`);
        }
        if (rawValue <= 0) {
          throw new BadRequestException(`conditions.${key} must be a positive number`);
        }
        continue;
      }

      // ── category_eq ─────────────────────────────────────────────────────────
      if (key === 'category_eq') {
        if (typeof rawValue !== 'string') {
          throw new BadRequestException('conditions.category_eq must be a string');
        }
        if (!knownCategories.has(rawValue)) {
          throw new BadRequestException(
            `conditions.category_eq "${rawValue}" is not a known category (valid: ${[...knownCategories].join(', ')})`,
          );
        }
        continue;
      }

      // ── leaveType_eq ───────────────────────────────────────────────────────
      if (key === 'leaveType_eq') {
        if (typeof rawValue !== 'string') {
          throw new BadRequestException('conditions.leaveType_eq must be a string');
        }
        if (!LEAVE_TYPE_SLUG_RX.test(rawValue)) {
          throw new BadRequestException(
            'conditions.leaveType_eq must be a lower_snake slug (2–40 chars, a–z / 0–9 / _)',
          );
        }
        continue;
      }

      // Other keys are silently allowed for forward-compatibility.
    }
  }
}
