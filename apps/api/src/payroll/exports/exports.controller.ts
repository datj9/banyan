import {
  Controller,
  Get,
  Put,
  Param,
  Query,
  Body,
  Req,
  Res,
  Inject,
  UseGuards,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsString, IsNotEmpty } from 'class-validator';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import {
  payRuns,
  payslips,
  payslipLines,
  employees,
  employeePayrollProfiles,
  payrollSettings,
} from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';
import { CRYPTO_PROVIDER, type CryptoProvider } from '@/crypto/crypto.port';
import { SalaryAuditService } from '@/payroll/audit.service';
import { auditEvent } from '@/payroll/audit-context';
import { BCAGenerator } from '@/payroll/exports/bank.id.bca';
import { VietcombankGenerator } from '@/payroll/exports/bank.vn.vietcombank';
import { GenericCsvGenerator } from '@/payroll/exports/bank.generic';
import { generateJournal, generateJournalFilename } from '@/payroll/exports/journal.csv';
import type { BankFileGenerator, BankFileInput } from '@/payroll/exports/exports.types';

// ─── Generator registry ───────────────────────────────────────────────────────

const GENERATORS: BankFileGenerator[] = [
  new BCAGenerator(),
  new VietcombankGenerator(),
  new GenericCsvGenerator(),
];

function generatorsForCountry(countryCode: string): BankFileGenerator[] {
  return GENERATORS.filter((g) => g.countries.includes(countryCode) || g.countries.includes('*'));
}

// ─── DTOs ─────────────────────────────────────────────────────────────────────

class UpsertSettingDto {
  @IsString() @IsNotEmpty() key!: string;
  @IsString() @IsNotEmpty() value!: string;
}

interface AuthedRequest extends Request {
  user: { id: string; email: string; role: string };
}

// ─── Exports download controller ──────────────────────────────────────────────

@ApiTags('payroll/exports')
@ApiBearerAuth()
@RequiresRoute('admin.payroll.exports')
@Controller('payroll/admin/runs/:id/exports')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
@Roles('hr', 'system_admin')
export class ExportsController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CRYPTO_PROVIDER) private readonly crypto: CryptoProvider,
    // Required (HR-42): a bulk export of bank accounts / payslip totals must always be auditable.
    private readonly audit: SalaryAuditService,
  ) {}

  /** Returns the bank file formats available for this run's country. */
  @Get('formats')
  async formats(@Param('id') id: string) {
    const run = await this.loadRun(id);
    const generators = generatorsForCountry(run.countryCode);
    return { formats: generators.map((g) => g.format) };
  }

  /** Streams the bank file for the requested format. */
  @Get('bank')
  async downloadBank(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Query('format') format: string,
    @Res() res: Response,
  ) {
    if (!format) throw new BadRequestException('format query param is required');

    const run = await this.loadRun(id);

    const generator = generatorsForCountry(run.countryCode).find((g) => g.format === format);
    if (!generator) {
      throw new BadRequestException(
        `format '${format}' is not valid for country '${run.countryCode}'`,
      );
    }

    const payerAccount = await this.loadPayerAccount(run.countryCode);
    const slipRows = await this.loadPayslipRows(id);

    const input: BankFileInput = {
      payRun: { id: run.id, countryCode: run.countryCode, period: run.period },
      payerAccount,
      payslips: slipRows.map((r) => ({
        employeeCode: r.employeeCode,
        employeeId: r.employeeId,
        employeeName: r.employeeName,
        bankName: r.bankName,
        bankAccount: r.bankAccount,
        netPay: Number(r.netPay),
        currency: r.currency,
        description: '',
      })),
    };

    await this.audit.record(
      auditEvent(req, {
        employeeId: '*',
        category: 'bank_account',
        fieldName: 'export',
        action: 'bulk_export',
        reasonCode: `export_${format}_${id}`,
      }),
    );

    const result = generator.generate(input);
    res.setHeader('Content-Type', result.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    res.send(result.body);
  }

  /** Streams the journal entry CSV for the pay run. */
  @Get('journal')
  async downloadJournal(@Req() req: AuthedRequest, @Param('id') id: string, @Res() res: Response) {
    const run = await this.loadRun(id);

    const slipRows = await this.db
      .select({
        id: payslips.id,
        employeeName: employees.fullName,
        grossEncrypted: payslips.grossEncrypted,
        netPayEncrypted: payslips.netPayEncrypted,
        keyId: payslips.keyId,
      })
      .from(payslips)
      .innerJoin(employees, eq(employees.id, payslips.employeeId))
      .where(eq(payslips.payRunId, id))
      .orderBy(asc(employees.fullName));

    const slipIds = slipRows.map((s) => s.id);
    const lineRows =
      slipIds.length > 0
        ? await this.db
            .select({
              payslipId: payslipLines.payslipId,
              componentCode: payslipLines.componentCode,
              kind: payslipLines.kind,
              amountEncrypted: payslipLines.amountEncrypted,
              keyId: payslipLines.keyId,
              displayOrder: payslipLines.displayOrder,
            })
            .from(payslipLines)
            .where(inArray(payslipLines.payslipId, slipIds))
            .orderBy(asc(payslipLines.displayOrder))
        : [];

    const linesBySlip = new Map<string, typeof lineRows>();
    for (const l of lineRows) {
      const bucket = linesBySlip.get(l.payslipId) ?? [];
      bucket.push(l);
      linesBySlip.set(l.payslipId, bucket);
    }

    // Decrypt slip totals + line amounts before the pure CSV builder runs.
    const journalPayslips = await Promise.all(
      slipRows.map(async (slip) => {
        const [gross, netPay] = await Promise.all([
          this.crypto.decryptNumber('payslip', slip.grossEncrypted, slip.keyId),
          this.crypto.decryptNumber('payslip', slip.netPayEncrypted, slip.keyId),
        ]);
        const lines = await Promise.all(
          (linesBySlip.get(slip.id) ?? []).map(async (line) => ({
            componentCode: line.componentCode,
            kind: line.kind,
            amount: await this.crypto.decryptNumber('payslip', line.amountEncrypted, line.keyId),
          })),
        );
        return { employeeName: slip.employeeName, gross, netPay, lines };
      }),
    );

    const csv = generateJournal({
      payRun: { period: run.period },
      payslips: journalPayslips,
    });

    await this.audit.record(
      auditEvent(req, {
        employeeId: '*',
        category: 'payslip_totals',
        fieldName: 'export',
        action: 'bulk_export',
        reasonCode: `export_journal_${id}`,
      }),
    );

    const filename = generateJournalFilename({ id: run.id, period: run.period });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  }

  // ─── Helpers ───────────────────────────────────────────────────────────────

  private async loadRun(id: string) {
    const [run] = await this.db
      .select({
        id: payRuns.id,
        countryCode: payRuns.countryCode,
        period: payRuns.period,
        status: payRuns.status,
      })
      .from(payRuns)
      .where(eq(payRuns.id, id))
      .limit(1);
    if (!run) throw new NotFoundException(`pay run ${id} not found`);
    return run;
  }

  /** Loads payer bank settings; throws 400 if any key is missing. */
  private async loadPayerAccount(countryCode: string) {
    const rows = await this.db
      .select({ key: payrollSettings.key, value: payrollSettings.value })
      .from(payrollSettings)
      .where(
        and(
          eq(payrollSettings.countryCode, countryCode),
          inArray(payrollSettings.key, [
            'payer_bank_name',
            'payer_bank_account',
            'payer_bank_code',
          ]),
        ),
      );

    const settings = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    if (
      !settings['payer_bank_name'] ||
      !settings['payer_bank_account'] ||
      !settings['payer_bank_code']
    ) {
      throw new BadRequestException(
        'Configure payer bank account in Payroll Settings before generating bank files',
      );
    }
    return {
      name: settings['payer_bank_name'],
      number: settings['payer_bank_account'],
      bankCode: settings['payer_bank_code'],
    };
  }

  /** Loads payslips with employee + bank info for the pay run. */
  private async loadPayslipRows(payRunId: string) {
    const rows = await this.db
      .select({
        employeeId: payslips.employeeId,
        employeeCode: employees.employeeCode,
        employeeName: employees.fullName,
        currency: payslips.currency,
        // netPay is encrypted under the payslip's own key (distinct from the
        // bank-account key on the profile row, aliased below).
        netPayEncrypted: payslips.netPayEncrypted,
        payslipKeyId: payslips.keyId,
        // prefer payroll profile bank (has keyId); fall back to employee record
        profileBankName: employeePayrollProfiles.bankName,
        profileBankAccount: employeePayrollProfiles.bankAccountEncrypted,
        profileKeyId: employeePayrollProfiles.keyId,
        employeeBankName: employees.bankName,
      })
      .from(payslips)
      .innerJoin(employees, eq(employees.id, payslips.employeeId))
      .leftJoin(
        employeePayrollProfiles,
        eq(employeePayrollProfiles.employeeId, payslips.employeeId),
      )
      .where(eq(payslips.payRunId, payRunId))
      .orderBy(asc(employees.fullName));

    return Promise.all(
      rows.map(async (r) => {
        let bankAccount = '';
        if (r.profileBankAccount && r.profileKeyId) {
          try {
            bankAccount = await this.crypto.decrypt('bank', r.profileBankAccount, r.profileKeyId);
          } catch {
            bankAccount = '';
          }
        }
        const netPay = await this.crypto.decryptNumber(
          'payslip',
          r.netPayEncrypted,
          r.payslipKeyId,
        );
        return {
          employeeId: r.employeeId,
          employeeCode: r.employeeCode,
          employeeName: r.employeeName,
          bankName: r.profileBankName ?? r.employeeBankName ?? '',
          bankAccount,
          netPay,
          currency: r.currency,
        };
      }),
    );
  }
}

// ─── Payroll settings admin controller ────────────────────────────────────────

@ApiTags('payroll/settings')
@ApiBearerAuth()
@RequiresRoute('admin.payroll.settings')
@Controller('payroll/admin/settings')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
@Roles('hr', 'system_admin')
export class PayrollSettingsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  async list(@Query('country') country?: string) {
    const cond = country ? eq(payrollSettings.countryCode, country) : undefined;
    const baseQ = this.db.select().from(payrollSettings).orderBy(asc(payrollSettings.countryCode));
    const rows = cond ? await baseQ.where(cond) : await baseQ;
    return { settings: rows };
  }

  @Put()
  async upsert(@Query('country') country: string, @Body() dto: UpsertSettingDto) {
    if (!country) throw new BadRequestException('country query param is required');
    await this.db
      .insert(payrollSettings)
      .values({ countryCode: country, key: dto.key, value: dto.value })
      .onConflictDoUpdate({
        target: [payrollSettings.countryCode, payrollSettings.key],
        set: { value: dto.value },
      });
    return { ok: true };
  }
}
