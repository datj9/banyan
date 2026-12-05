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
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsInt,
  IsBoolean,
  IsIn,
  MaxLength,
  Allow,
  Min,
  Max,
} from 'class-validator';
import { asc, desc, eq } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { payrollComponents, payrollConstants, taxBrackets, payslipLines } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';
import { validateFormula, type ValidationError } from '@/payroll/payroll.validator';
import { findRunGatedOp } from '@/payroll/payroll.run-gate';
import { evaluate } from '@/payroll/payroll.engine';
import { deriveEmployeeIndices } from '@/payroll/payroll.context';
import type { FormulaAst, BracketTable } from '@/payroll/payroll.types';

const COMPONENT_KINDS = ['earning', 'deduction', 'employer_cost', 'computed'] as const;
const PREVIEW_EXTRA_MAX_KEYS = 100;
const PREVIEW_EXTRA_KEY_RX = /^[a-z][a-zA-Z0-9_.:-]{0,79}$/;
const MONEY_LIMIT = 1_000_000_000_000;

// Structural validation plus the temporary run gate (see payroll.run-gate.ts):
// a formula the payroll runner cannot evaluate must never be saved.
function validateSavableFormula(formula: unknown): ValidationError | null {
  return validateFormula(formula) ?? findRunGatedOp(formula);
}

export class ComponentCreateDto {
  @IsString()
  @MaxLength(10)
  countryCode!: string;

  @IsString()
  @MaxLength(80)
  code!: string;

  @IsString()
  @MaxLength(120)
  name!: string;

  @IsIn(COMPONENT_KINDS as unknown as string[])
  kind!: (typeof COMPONENT_KINDS)[number];

  @Allow()
  formula!: unknown;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  displayOrder?: number;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class ComponentPatchDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsIn(COMPONENT_KINDS as unknown as string[])
  kind?: (typeof COMPONENT_KINDS)[number];

  @IsOptional()
  @Allow()
  formula?: unknown;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  displayOrder?: number;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class PreviewDto {
  @IsString()
  @MaxLength(10)
  countryCode!: string;

  @Allow()
  formula!: unknown;

  @Allow()
  syntheticEmployee!: {
    baseSalary: number;
    dependents: number;
    ptkpStatus: string;
    regionCode: string;
  };

  @IsOptional()
  @Allow()
  extraComputed?: Record<string, number>;
}

@ApiTags('admin/payroll/components')
@ApiBearerAuth()
@RequiresRoute('admin.payroll.components')
@Controller('admin/payroll/components')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
@Roles('hr', 'system_admin')
export class PayrollComponentsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  async list(@Query('country') country: string) {
    if (!country) throw new BadRequestException('country query param is required');

    const rows = await this.db
      .select()
      .from(payrollComponents)
      .where(eq(payrollComponents.countryCode, country.toUpperCase()))
      .orderBy(asc(payrollComponents.displayOrder));

    return { components: rows };
  }

  @Post()
  async create(@Body() dto: ComponentCreateDto) {
    const err = validateSavableFormula(dto.formula);
    if (err) throw new BadRequestException(`Invalid formula at ${err.path}: ${err.message}`);

    const [component] = await this.db
      .insert(payrollComponents)
      .values({
        countryCode: dto.countryCode.toUpperCase(),
        code: dto.code,
        name: dto.name,
        kind: dto.kind,
        formula: dto.formula as object,
        displayOrder: dto.displayOrder ?? 0,
        active: dto.active ?? true,
      })
      .returning();

    return { component };
  }

  @Patch(':id')
  async patch(@Param('id') id: string, @Body() dto: ComponentPatchDto) {
    if (dto.formula !== undefined) {
      const err = validateSavableFormula(dto.formula);
      if (err) throw new BadRequestException(`Invalid formula at ${err.path}: ${err.message}`);
    }

    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (dto.name !== undefined) updates['name'] = dto.name;
    if (dto.kind !== undefined) updates['kind'] = dto.kind;
    if (dto.formula !== undefined) updates['formula'] = dto.formula;
    if (dto.displayOrder !== undefined) updates['displayOrder'] = dto.displayOrder;
    if (dto.active !== undefined) updates['active'] = dto.active;

    const [component] = await this.db
      .update(payrollComponents)
      .set(updates)
      .where(eq(payrollComponents.id, id))
      .returning();

    if (!component) throw new NotFoundException();
    return { component };
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    const [component] = await this.db
      .select()
      .from(payrollComponents)
      .where(eq(payrollComponents.id, id))
      .limit(1);

    if (!component) throw new NotFoundException();

    // Check if this component code has been used in any payslip line
    const [usedLine] = await this.db
      .select({ id: payslipLines.id })
      .from(payslipLines)
      .where(eq(payslipLines.componentCode, component.code))
      .limit(1);

    if (usedLine) {
      // Soft delete: deactivate instead of hard delete
      const [updated] = await this.db
        .update(payrollComponents)
        .set({ active: false, updatedAt: new Date() })
        .where(eq(payrollComponents.id, id))
        .returning();
      return { deleted: false, component: updated };
    }

    await this.db.delete(payrollComponents).where(eq(payrollComponents.id, id));
    return { deleted: true };
  }

  @Post('preview')
  async preview(@Body() dto: PreviewDto) {
    const countryCode = dto.countryCode.toUpperCase();
    validatePreviewInput(dto);

    const err = validateSavableFormula(dto.formula);
    if (err) {
      return { result: null, error: `Invalid formula at ${err.path}: ${err.message}` };
    }

    try {
      // Load latest constants for this country
      const constantRows = await this.db
        .select()
        .from(payrollConstants)
        .where(eq(payrollConstants.countryCode, countryCode))
        .orderBy(desc(payrollConstants.effectiveFrom));

      const constantsMap = new Map<string, number>();
      const seenKeys = new Set<string>();
      for (const row of constantRows) {
        if (!seenKeys.has(row.key)) {
          seenKeys.add(row.key);
          constantsMap.set(row.key, Number(row.value));
        }
      }

      // Load latest brackets for this country
      const bracketRows = await this.db
        .select()
        .from(taxBrackets)
        .where(eq(taxBrackets.countryCode, countryCode))
        .orderBy(desc(taxBrackets.effectiveFrom));

      const bracketsMap = new Map<string, BracketTable>();
      const seenCodes = new Set<string>();
      for (const row of bracketRows) {
        if (!seenCodes.has(row.code)) {
          seenCodes.add(row.code);
          bracketsMap.set(row.code, {
            code: row.code,
            countryCode: row.countryCode,
            kind: row.kind as 'marginal' | 'flat',
            effectiveFrom: row.effectiveFrom,
            rows: row.rows as { threshold: number; rate: number }[],
          });
        }
      }

      const synth = dto.syntheticEmployee ?? {
        baseSalary: 10_000_000,
        dependents: 0,
        ptkpStatus: 'TK/0',
        regionCode: '',
      };

      const { ptkpTableIndex, regionIndex } = deriveEmployeeIndices(
        synth.ptkpStatus,
        synth.regionCode,
        constantsMap,
      );

      const ctx = {
        countryCode,
        employee: {
          baseSalary: synth.baseSalary,
          dependents: synth.dependents,
          ptkpStatus: synth.ptkpStatus,
          regionCode: synth.regionCode,
          ptkpTableIndex,
          regionIndex,
        },
        constants: constantsMap,
        brackets: bracketsMap,
        attributes: new Map<string, string>(),
        numericAttributes: new Map<string, number>(),
      };

      const computed = dto.extraComputed
        ? new Map(Object.entries(dto.extraComputed))
        : new Map<string, number>();

      const result = evaluate(dto.formula as FormulaAst, ctx, computed);
      return { result };
    } catch (e) {
      return { result: null, error: e instanceof Error ? e.message : String(e) };
    }
  }
}

function validatePreviewInput(dto: PreviewDto): void {
  const synth = dto.syntheticEmployee;
  if (synth !== undefined) {
    if (
      !Number.isFinite(synth.baseSalary) ||
      synth.baseSalary < 0 ||
      synth.baseSalary > MONEY_LIMIT
    ) {
      throw new BadRequestException(
        `syntheticEmployee.baseSalary must be between 0 and ${MONEY_LIMIT}`,
      );
    }
    if (!Number.isInteger(synth.dependents) || synth.dependents < 0 || synth.dependents > 20) {
      throw new BadRequestException(
        'syntheticEmployee.dependents must be an integer between 0 and 20',
      );
    }
    if (typeof synth.ptkpStatus !== 'string' || synth.ptkpStatus.length > 20) {
      throw new BadRequestException('syntheticEmployee.ptkpStatus must be at most 20 characters');
    }
    if (typeof synth.regionCode !== 'string' || synth.regionCode.length > 32) {
      throw new BadRequestException('syntheticEmployee.regionCode must be at most 32 characters');
    }
  }

  if (dto.extraComputed === undefined) return;
  const entries = Object.entries(dto.extraComputed);
  if (entries.length > PREVIEW_EXTRA_MAX_KEYS) {
    throw new BadRequestException(
      `extraComputed must contain at most ${PREVIEW_EXTRA_MAX_KEYS} entries`,
    );
  }
  for (const [key, value] of entries) {
    if (!PREVIEW_EXTRA_KEY_RX.test(key)) {
      throw new BadRequestException(
        `extraComputed.${key} must be a valid identifier up to 80 chars`,
      );
    }
    if (!Number.isFinite(value) || value < -MONEY_LIMIT || value > MONEY_LIMIT) {
      throw new BadRequestException(
        `extraComputed.${key} must be between -${MONEY_LIMIT} and ${MONEY_LIMIT}`,
      );
    }
  }
}
