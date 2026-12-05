import {
  Controller,
  Get,
  Put,
  Body,
  Param,
  Query,
  UseGuards,
  Inject,
  NotFoundException,
  BadRequestException,
  Request,
} from '@nestjs/common';
import { SalaryAuditService } from '@/payroll/audit.service';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { IsString, IsNumber, IsOptional, IsInt, MaxLength, Min } from 'class-validator';
import { and, eq } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { employeePayrollProfiles, employees } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';
import { CRYPTO_PROVIDER, type CryptoProvider } from '@/crypto/crypto.port';
import {
  CountryAttributesService,
  type CountryAttribute,
} from '@/payroll/country-attributes.service';

export class ProfileUpsertDto {
  @IsNumber()
  @Min(0)
  baseSalary!: number;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  ptkpStatus?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  dependents?: number;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  regionCode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  bankName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  bankAccount?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  taxId?: string;
}

// Legacy categorical DTO fields, keyed by the country-attribute schema key
// they map to. Only a key present in this map can ever enter declaredValues
// below — so a field a country hasn't declared (e.g. ptkpStatus for VN) is
// silently dropped rather than sent to CountryAttributesService, which would
// reject it as "not a declared attribute for this country".
const LEGACY_ATTRIBUTE_FIELDS: Record<string, 'ptkpStatus' | 'regionCode'> = {
  ptkp_status: 'ptkpStatus',
  region_code: 'regionCode',
};

/**
 * Builds the value map to validate against a country's declared attribute
 * schema — driven by the schema's keys, never by the DTO's raw fields (H2).
 * A field is included only when it maps to a key the country actually
 * declared AND the caller provided a non-empty value for it; an absent or
 * empty field is treated as "not sent" rather than validated.
 */
export function buildDeclaredAttributeValues(
  schema: readonly CountryAttribute[],
  dto: Pick<ProfileUpsertDto, 'ptkpStatus' | 'regionCode'>,
): Record<string, string> {
  const declaredValues: Record<string, string> = {};
  for (const attribute of schema) {
    const dtoField = LEGACY_ATTRIBUTE_FIELDS[attribute.key];
    if (dtoField === undefined) continue;

    const value = dto[dtoField];
    if (value !== undefined && value !== '') {
      declaredValues[attribute.key] = value;
    }
  }
  return declaredValues;
}

async function decryptProfile(
  crypto: CryptoProvider,
  profile: {
    baseSalaryEncrypted: string;
    keyId: string;
    bankAccountEncrypted: string | null;
    taxIdEncrypted: string | null;
    bankName: string | null;
    ptkpStatus: string;
    dependents: number;
    regionCode: string;
    countryCode: string;
    employeeId: string;
    createdAt: Date;
    updatedAt: Date;
  },
) {
  return {
    ...profile,
    baseSalaryDecrypted: await crypto.decryptNumber(
      'salary',
      profile.baseSalaryEncrypted,
      profile.keyId,
    ),
    bankAccountDecrypted: profile.bankAccountEncrypted
      ? await crypto.decrypt('bank', profile.bankAccountEncrypted, profile.keyId)
      : null,
    taxIdDecrypted: profile.taxIdEncrypted
      ? await crypto.decrypt('tax', profile.taxIdEncrypted, profile.keyId)
      : null,
  };
}

@ApiTags('admin/payroll/profiles')
@ApiBearerAuth()
@RequiresRoute('admin.payroll.profiles')
@Controller('admin/payroll/profiles')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
@Roles('hr', 'system_admin')
export class PayrollProfilesController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CRYPTO_PROVIDER) private readonly crypto: CryptoProvider,
    private readonly audit: SalaryAuditService,
    private readonly countryAttributes: CountryAttributesService,
  ) {}

  @Get()
  async list(@Query('country') country: string, @Request() req: { user: { id: string } }) {
    if (!country) throw new BadRequestException('country query param is required');

    const userId = req.user.id;

    // One audit row per page-load instead of one per row — keeps the log
    // readable while still recording who scanned what.
    await this.audit.record({
      actorId: userId,
      employeeId: '*',
      fieldName: 'base_salary',
      action: 'admin_view',
      reasonCode: `profiles_list_${country.toUpperCase()}`,
    });

    const rows = await this.db
      .select({
        profile: employeePayrollProfiles,
        fullName: employees.fullName,
        employeeCode: employees.employeeCode,
      })
      .from(employeePayrollProfiles)
      .innerJoin(employees, eq(employeePayrollProfiles.employeeId, employees.id))
      .where(
        and(
          eq(employeePayrollProfiles.countryCode, country.toUpperCase()),
          eq(employees.active, true),
        ),
      );

    const profiles = await Promise.all(
      rows.map(async ({ profile, fullName, employeeCode }) => ({
        employeeId: profile.employeeId,
        countryCode: profile.countryCode,
        ptkpStatus: profile.ptkpStatus,
        dependents: profile.dependents,
        regionCode: profile.regionCode,
        bankName: profile.bankName,
        createdAt: profile.createdAt,
        updatedAt: profile.updatedAt,
        fullName,
        employeeCode,
        baseSalaryDecrypted: await this.crypto.decryptNumber(
          'salary',
          profile.baseSalaryEncrypted,
          profile.keyId,
        ),
      })),
    );

    return { profiles };
  }

  @Get(':employeeId')
  async detail(@Param('employeeId') employeeId: string, @Request() req: { user: { id: string } }) {
    const userId = req.user.id;

    const [row] = await this.db
      .select({
        profile: employeePayrollProfiles,
        fullName: employees.fullName,
        employeeCode: employees.employeeCode,
      })
      .from(employeePayrollProfiles)
      .innerJoin(employees, eq(employeePayrollProfiles.employeeId, employees.id))
      .where(eq(employeePayrollProfiles.employeeId, employeeId))
      .limit(1);

    if (!row) throw new NotFoundException();

    const { profile, fullName, employeeCode } = row;

    // Decrypting an individual profile = an admin opened the salary detail
    // panel. This exposes salary AND (when present) bank account + tax id, so
    // log each category that is actually decrypted — not just base_salary —
    // or the audit understates what the admin saw.
    await this.audit.record({
      actorId: userId,
      employeeId,
      category: 'salary',
      fieldName: 'base_salary',
      action: 'admin_view',
      reasonCode: 'profile_detail_open',
    });
    if (profile.bankAccountEncrypted) {
      await this.audit.record({
        actorId: userId,
        employeeId,
        category: 'bank_account',
        fieldName: 'bank_account',
        action: 'admin_view',
        reasonCode: 'profile_detail_open',
      });
    }
    if (profile.taxIdEncrypted) {
      await this.audit.record({
        actorId: userId,
        employeeId,
        category: 'tax_id',
        fieldName: 'tax_id',
        action: 'admin_view',
        reasonCode: 'profile_detail_open',
      });
    }

    return {
      profile: {
        ...(await decryptProfile(this.crypto, profile)),
        fullName,
        employeeCode,
      },
    };
  }

  @Put(':employeeId')
  async upsert(
    @Param('employeeId') employeeId: string,
    @Body() dto: ProfileUpsertDto,
    @Request() req: { user: { id: string } },
  ) {
    const userId = req.user.id;
    // Verify employee exists
    const [emp] = await this.db
      .select({ id: employees.id, countryCode: employees.countryCode })
      .from(employees)
      .where(eq(employees.id, employeeId))
      .limit(1);

    if (!emp) throw new NotFoundException('Employee not found');

    // Country-specific validation: which categorical values (VN region,
    // ID PTKP status, ...) are valid is a data-declared closed set per
    // country_payroll_attributes — reject typos so a stray "Region 1" /
    // "tk/0 " never ships into the payroll calculator (where it would
    // silently default to Region IV / first PTKP table). declaredValues is
    // built from the country's own schema (H2) — a legacy field the country
    // hasn't declared (e.g. ptkpStatus for VN) must never reach validate().
    //
    // A country with NO declared rows is deliberately not rejected: the DTO
    // carries no free-form attribute keys, only the two legacy columns, and
    // for such countries the web form renders them as free-text inputs (and
    // resends the stored 'TK/0' default). They are stored as-is, unvalidated,
    // until the country declares attributes. Covered in
    // payroll-controllers.test.ts ("no declared attributes").
    const schema = await this.countryAttributes.getSchema(emp.countryCode);
    const declaredValues = buildDeclaredAttributeValues(schema, dto);
    const errors = CountryAttributesService.validateAgainstSchema(schema, declaredValues);
    if (errors.length > 0) {
      throw new BadRequestException(errors.map((e) => `${e.path}: ${e.message}`).join('; '));
    }

    const { ciphertext: baseSalaryEncrypted, keyId } = await this.crypto.encryptNumber(
      'salary',
      dto.baseSalary,
    );

    const bankAccountEncrypted = dto.bankAccount
      ? (await this.crypto.encrypt('bank', dto.bankAccount)).ciphertext
      : undefined;

    const taxIdEncrypted = dto.taxId
      ? (await this.crypto.encrypt('tax', dto.taxId)).ciphertext
      : undefined;

    const values = {
      employeeId,
      countryCode: emp.countryCode,
      baseSalaryEncrypted,
      keyId,
      ptkpStatus: dto.ptkpStatus ?? 'TK/0',
      dependents: dto.dependents ?? 0,
      regionCode: dto.regionCode ?? '',
      bankName: dto.bankName ?? null,
      bankAccountEncrypted: bankAccountEncrypted ?? null,
      taxIdEncrypted: taxIdEncrypted ?? null,
      updatedAt: new Date(),
    };

    const [profile] = await this.db
      .insert(employeePayrollProfiles)
      .values(values)
      .onConflictDoUpdate({
        target: employeePayrollProfiles.employeeId,
        set: {
          baseSalaryEncrypted,
          keyId,
          ptkpStatus: values.ptkpStatus,
          dependents: values.dependents,
          regionCode: values.regionCode,
          bankName: values.bankName,
          bankAccountEncrypted: values.bankAccountEncrypted,
          taxIdEncrypted: values.taxIdEncrypted,
          updatedAt: values.updatedAt,
        },
      })
      .returning();

    await this.audit.record({
      actorId: userId,
      employeeId,
      fieldName: 'base_salary',
      action: 'write',
      reasonCode: 'salary_change_by_admin',
    });

    if (!profile) throw new Error('Upsert failed');

    return {
      profile: {
        ...(await decryptProfile(this.crypto, profile)),
      },
    };
  }
}
