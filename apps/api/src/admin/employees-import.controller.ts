import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Post,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiProperty, ApiTags } from '@nestjs/swagger';
import {
  IsArray,
  IsOptional,
  IsString,
  ValidateNested,
  ArrayMaxSize,
  IsIn,
  IsInt,
} from 'class-validator';
import { Type } from 'class-transformer';
import { eq, inArray } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import { DB, type Db } from '@/db/db.module';
import { employees as employeesTable } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { AuthService } from '@/auth/auth.service';
import {
  EmployeesImportService,
  buildEmployeesImportTemplateWorkbook,
  IMPORT_FIELDS,
  EMPLOYMENT_STATUSES_LIST,
  type ValidateRowInput,
  type ImportField,
} from '@/admin/employees-import.service';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';

const MAX_UPLOAD = 5 * 1024 * 1024;
const ALLOWED_TYPES = new Set([
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'text/csv',
  'application/csv',
  'application/octet-stream',
]);

class CommitRowDto {
  @ApiProperty()
  @IsString()
  email!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  fullName?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  employeeCode?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  jobGrade?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  title?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  employmentStatus?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  costCenterName?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  managerEmail?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  joinDate?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  probationEndDate?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  countryCode?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  salaryCurrency?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  phone?: string;
}

class CommitDto {
  @ApiProperty({ type: [CommitRowDto] })
  @IsArray()
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => CommitRowDto)
  rows!: CommitRowDto[];

  @ApiProperty({ enum: ['skip', 'fail'], required: false })
  @IsOptional()
  @IsIn(['skip', 'fail'])
  onDuplicate?: 'skip' | 'fail';
}

class ValidateDto {
  @ApiProperty({ type: [CommitRowDto] })
  @IsArray()
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => CommitRowDto)
  rows!: CommitRowDto[];

  @ApiProperty({ required: false, type: [Number] })
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  rowIndices?: number[];
}

interface ValidateRowResponse {
  index: number;
  cellErrors: Partial<Record<ImportField, string>>;
  warnings: Partial<Record<ImportField, string>>;
}

interface ValidateResponse {
  results: ValidateRowResponse[];
  allowedValues: {
    jobGrades: string[];
    countries: string[];
    employmentStatuses: string[];
  };
}

interface CommitResult {
  index: number;
  email: string;
  ok: boolean;
  error?: string;
  employeeCode?: string;
  password?: string;
}

@ApiTags('admin/employees/import')
@ApiBearerAuth()
@RequiresRoute('admin.employees.import')
@Controller('admin/employees/import')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
@Roles('hr', 'system_admin')
export class EmployeesImportController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly importer: EmployeesImportService,
    private readonly auth: AuthService,
  ) {}

  @Get('template')
  async template(
    @Res() res: { setHeader: (name: string, value: string) => void; send: (body: Buffer) => void },
  ) {
    const caches = await this.importer.loadValidationCaches();
    const workbook = buildEmployeesImportTemplateWorkbook(caches);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', 'attachment; filename="employees-import-template.xlsx"');
    res.send(workbook);
  }

  @Post('validate')
  async validate(@Body() dto: ValidateDto): Promise<ValidateResponse> {
    if (!dto.rows || dto.rows.length === 0) {
      throw new BadRequestException('rows required');
    }

    const caches = await this.importer.loadValidationCaches();

    // Batch-check for duplicate emails in one query.
    const allEmails = dto.rows
      .map((r) => (r.email ?? '').trim().toLowerCase())
      .filter((e) => e.length > 0);

    const existingEmailSet = new Set<string>();
    if (allEmails.length > 0) {
      const existingRows = await this.db
        .select({ email: employeesTable.email })
        .from(employeesTable)
        .where(inArray(employeesTable.email, allEmails));
      for (const row of existingRows) {
        existingEmailSet.add(row.email);
      }
    }

    // Determine which row indices to validate.
    const indicesToValidate = dto.rowIndices != null ? dto.rowIndices : dto.rows.map((_, i) => i);

    const results: ValidateRowResponse[] = [];

    for (const index of indicesToValidate) {
      const row = dto.rows[index];
      if (!row) continue;

      const { cellErrors, normalized: _normalized } = await this.importer.validateRow(
        row as ValidateRowInput,
        caches,
      );

      const warnings: Partial<Record<ImportField, string>> = {};
      const email = (row.email ?? '').trim().toLowerCase();
      if (!cellErrors.email && email && existingEmailSet.has(email)) {
        warnings.email = 'email already exists (will be skipped)';
      }

      results.push({ index, cellErrors, warnings });
    }

    const allowedValues = {
      jobGrades: [...caches.jobGradeCache],
      countries: [...caches.countryCache],
      employmentStatuses: [...EMPLOYMENT_STATUSES_LIST],
    };

    return { results, allowedValues };
  }

  @Post('preview')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } },
  })
  async preview(@UploadedFile() file: Express.Multer.File, @Req() req: { user: { id: string } }) {
    if (!file) throw new BadRequestException('file required');
    if (file.size === 0) throw new BadRequestException('file is empty');
    if (file.size > MAX_UPLOAD) throw new BadRequestException('file too large (max 5 MB)');
    if (!ALLOWED_TYPES.has(file.mimetype) && !/\.(xlsx|xls|csv)$/i.test(file.originalname)) {
      throw new BadRequestException(`unsupported file type: ${file.mimetype}`);
    }

    const parsed = this.importer.parseSpreadsheet(file.buffer, file.originalname);
    const [mapped, caches] = await Promise.all([
      this.importer.mapColumns(req.user.id, parsed),
      this.importer.loadValidationCaches(),
    ]);

    return {
      headers: parsed.headers,
      mapping: mapped.mapping,
      confidence: mapped.confidence,
      fields: IMPORT_FIELDS,
      rowCount: parsed.rows.length,
      // Return all raw rows so the client can re-derive the mapped preview
      // after the user adjusts the mapping (no second upload needed).
      rawRows: parsed.rows,
      // Pre-loaded allowed values so the UI can render dropdowns immediately
      // without an extra /validate round trip.
      allowedValues: {
        jobGrades: [...caches.jobGradeCache],
        countries: [...caches.countryCache],
        employmentStatuses: [...EMPLOYMENT_STATUSES_LIST],
      },
    };
  }

  @Post('commit')
  async commit(@Body() dto: CommitDto) {
    if (!dto.rows || dto.rows.length === 0) {
      throw new BadRequestException('rows required');
    }
    const onDuplicate = dto.onDuplicate ?? 'skip';

    const caches = await this.importer.loadValidationCaches();

    const results: CommitResult[] = [];

    for (let i = 0; i < dto.rows.length; i++) {
      const row = dto.rows[i]!;
      const email = (row.email ?? '').trim().toLowerCase();
      if (!email) {
        results.push({ index: i, email: '', ok: false, error: 'email required' });
        continue;
      }

      const validation = await this.importer.validateRow(row as ValidateRowInput, caches);
      const firstError = Object.values(validation.cellErrors).filter(Boolean)[0];
      if (firstError) {
        results.push({ index: i, email, ok: false, error: firstError });
        continue;
      }

      // Duplicate detection — skipped/failed before user creation.
      const [existing] = await this.db
        .select({ id: employeesTable.id })
        .from(employeesTable)
        .where(eq(employeesTable.email, email))
        .limit(1);
      if (existing) {
        if (onDuplicate === 'fail') {
          results.push({ index: i, email, ok: false, error: 'employee already exists' });
        } else {
          results.push({ index: i, email, ok: false, error: 'skipped (already exists)' });
        }
        continue;
      }

      const password = randomBytes(9).toString('base64url');
      try {
        const employeeCode =
          row.employeeCode?.trim().toUpperCase() ||
          'RKS-' + randomBytes(3).toString('hex').toUpperCase();
        await this.auth.invite(email, password, 'employee', {
          fullName: row.fullName,
          jobGrade: validation.normalized.jobGrade,
          employmentStatus: validation.normalized.employmentStatus,
          salaryCurrency: row.salaryCurrency?.toUpperCase(),
          countryCode: validation.normalized.countryCode,
          managerId: validation.normalized.managerId,
          costCenterId: validation.normalized.costCenterId,
          title: row.title,
          employeeCode,
          joinDate: validation.normalized.joinDate,
          probationEndDate: validation.normalized.probationEndDate,
        });
        results.push({ index: i, email, ok: true, employeeCode, password });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'unknown error';
        results.push({ index: i, email, ok: false, error: msg });
      }
    }

    const summary = {
      total: results.length,
      created: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).length,
    };
    return { summary, results };
  }
}
