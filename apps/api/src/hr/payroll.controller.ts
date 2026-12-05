import {
  Controller,
  Get,
  UseGuards,
  Inject,
  Logger,
  Optional,
  Req,
  Res,
  Query,
  NotFoundException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { Queue } from 'bullmq';
import { DB, type Db } from '@/db/db.module';
import { employees, payRuns, payslips, payslipLines, payrollComponents } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { CRYPTO_PROVIDER, type CryptoProvider } from '@/crypto/crypto.port';
import { SalaryAuditService } from '@/payroll/audit.service';
import { auditEvent } from '@/payroll/audit-context';
import { renderPayslipPdf, type PayslipPdfInput } from '@/payroll/payslip.pdf';
import { generatePayslipPassword } from '@/payroll/payslip-password';
import {
  PAYSLIP_PASSWORD_QUEUE,
  PAYSLIP_PASSWORD_QUEUE_NAME,
  type PayslipPasswordJobData,
} from '@/payroll/payslip-password.tokens';

interface AuthedRequest extends Request {
  user: { id: string; email: string; role: string };
}

const VISIBLE_STATUSES = ['released', 'posted'] as const;

interface ResolvedPayslip {
  /** UUID of the payslips row — used to load/store pdf_password_encrypted. */
  payslipId: string;
  period: string;
  currency: string;
  employeeId: string;
  employeeName: string;
  /** Employee email address — used for lazy password delivery. */
  email: string;
  grossEarnings: number;
  totalDeductions: number;
  totalEmployerCost: number;
  netPay: number;
  lines: Array<{
    code: string;
    name: string;
    kind: 'earning' | 'deduction' | 'employer_cost' | 'computed';
    amount: number;
  }>;
}

@ApiTags('payroll')
@ApiBearerAuth()
@Controller('payroll')
@UseGuards(JwtAuthGuard)
export class PayrollController {
  private readonly logger = new Logger(PayrollController.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CRYPTO_PROVIDER) private readonly crypto: CryptoProvider,
    // Required (HR-42): a self-service payslip read must always be auditable.
    private readonly audit: SalaryAuditService,
    // Optional (HR-43): queue for lazy password delivery on legacy payslips.
    @Optional() @Inject(PAYSLIP_PASSWORD_QUEUE) private readonly passwordQueue?: Queue,
  ) {}

  /** All released periods the caller has a payslip for — used to populate the period selector. */
  @Get('my-payslips')
  async myPayslips(@Req() req: AuthedRequest) {
    const [emp] = await this.db
      .select({ id: employees.id })
      .from(employees)
      .where(eq(employees.email, req.user.email))
      .limit(1);

    if (!emp) return { periods: [] };

    const rows = await this.db
      .select({ period: payRuns.period })
      .from(payslips)
      .innerJoin(
        payRuns,
        and(eq(payslips.payRunId, payRuns.id), inArray(payRuns.status, [...VISIBLE_STATUSES])),
      )
      .where(eq(payslips.employeeId, emp.id))
      .orderBy(desc(payRuns.period));

    return { periods: rows.map((r) => r.period) };
  }

  /** Full payslip detail for the caller. Defaults to the most recently released period. */
  @Get('my-payslip')
  async myPayslip(@Req() req: AuthedRequest, @Query('period') period?: string) {
    const slip = await this.loadCallerPayslip(req.user.email, period);
    if (slip) {
      // Fail-closed: an employee viewing their OWN payslip totals is logged too.
      await this.audit.record(
        auditEvent(req, {
          employeeId: slip.employeeId,
          ownerUserId: req.user.id,
          category: 'payslip_totals',
          fieldName: 'payslip',
          action: 'read',
          reasonCode: `my_payslip_${slip.period}`,
        }),
      );
    }
    return { payslip: slip };
  }

  /** PDF download of the current (or named) period's payslip. */
  @Get('my-payslip/pdf')
  async myPayslipPdf(
    @Req() req: AuthedRequest,
    @Res() res: Response,
    @Query('period') period?: string,
  ) {
    const slip = await this.loadCallerPayslip(req.user.email, period);
    if (!slip) throw new NotFoundException('No released payslip for the requested period');

    await this.audit.record(
      auditEvent(req, {
        employeeId: slip.employeeId,
        ownerUserId: req.user.id,
        category: 'payslip_totals',
        fieldName: 'payslip',
        action: 'read',
        reasonCode: `payslip_pdf_${slip.period}`,
      }),
    );

    const pdfInput: PayslipPdfInput = {
      employeeName: slip.employeeName,
      period: slip.period,
      currency: slip.currency,
      lines: slip.lines,
      grossEarnings: slip.grossEarnings,
      totalDeductions: slip.totalDeductions,
      totalEmployerCost: slip.totalEmployerCost,
      netPay: slip.netPay,
    };

    const plaintextPassword = await this.resolvePayslipPassword(slip.payslipId, slip);
    const buf = await renderPayslipPdf(
      pdfInput,
      plaintextPassword ? { password: plaintextPassword } : undefined,
    );

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="payslip-${slip.period}.pdf"`);
    res.send(buf);
  }

  /**
   * Returns the plaintext PDF password for a payslip, generating and storing
   * it lazily if it hasn't been set yet (legacy released payslips).
   *
   * Returns null when no CryptoProvider is available (test / unconfigured env).
   * The plaintext password is never persisted — only held in memory during this request.
   */
  private async resolvePayslipPassword(
    payslipId: string,
    slip: ResolvedPayslip,
  ): Promise<string | null> {
    const [row] = await this.db
      .select({
        pdfPasswordEncrypted: payslips.pdfPasswordEncrypted,
        pdfPasswordKeyId: payslips.pdfPasswordKeyId,
        keyId: payslips.keyId,
      })
      .from(payslips)
      .where(eq(payslips.id, payslipId))
      .limit(1);

    if (!row) return null;

    if (row.pdfPasswordEncrypted) {
      // Existing password — decrypt with the password's own keyId. Legacy rows
      // written before 0068 have a null pdfPasswordKeyId; fall back to the
      // totals keyId, which shares the 'payslip' domain.
      return this.crypto.decrypt(
        'payslip',
        row.pdfPasswordEncrypted,
        row.pdfPasswordKeyId ?? row.keyId,
      );
    }

    // Legacy payslip: no password yet. Lazy-generate and store it now.
    return this.lazyGenerateAndStorePassword(payslipId, slip);
  }

  /**
   * Generates a password for a legacy payslip that was released before HR-43.
   * Stores the ciphertext and optionally enqueues the delivery job.
   * Returns the plaintext password so this download is protected immediately.
   */
  private async lazyGenerateAndStorePassword(
    payslipId: string,
    slip: ResolvedPayslip,
  ): Promise<string | null> {
    this.logger.log(
      `payslipId=${payslipId}: lazy-generating PDF password for legacy payslip (period=${slip.period})`,
    );

    const plaintextPassword = generatePayslipPassword();
    const encrypted = await this.crypto.encrypt('payslip', plaintextPassword);

    // Conditional UPDATE: only the first concurrent download for this payslip
    // wins (the IS NULL guard). RETURNING tells us whether we won. If a parallel
    // request already stored a password, we MUST serve that one — not our local
    // plaintext — or the employee would receive a PDF locked with a password
    // that was never emailed (race H-1).
    const updatedRows = await this.db
      .update(payslips)
      .set({ pdfPasswordEncrypted: encrypted.ciphertext, pdfPasswordKeyId: encrypted.keyId })
      .where(and(eq(payslips.id, payslipId), isNull(payslips.pdfPasswordEncrypted)))
      .returning({ id: payslips.id });

    if (updatedRows.length === 0) {
      // Lost the race — another request stored the canonical password first.
      // Re-read and decrypt it; do not enqueue (the winner already did).
      const [winning] = await this.db
        .select({
          pdfPasswordEncrypted: payslips.pdfPasswordEncrypted,
          pdfPasswordKeyId: payslips.pdfPasswordKeyId,
          keyId: payslips.keyId,
        })
        .from(payslips)
        .where(eq(payslips.id, payslipId))
        .limit(1);
      if (!winning?.pdfPasswordEncrypted) return null;
      return this.crypto.decrypt(
        'payslip',
        winning.pdfPasswordEncrypted,
        winning.pdfPasswordKeyId ?? winning.keyId,
      );
    }

    if (this.passwordQueue) {
      const jobData: PayslipPasswordJobData = {
        payslipId,
        employeeId: slip.employeeId,
        email: slip.email,
        employeeName: slip.employeeName,
        period: slip.period,
        password: plaintextPassword,
      };
      await this.passwordQueue.add(PAYSLIP_PASSWORD_QUEUE_NAME, jobData, {
        jobId: payslipId,
        removeOnComplete: true,
        removeOnFail: { age: 86400 },
      });
    }

    return plaintextPassword;
  }

  private async loadCallerPayslip(
    email: string,
    period: string | undefined,
  ): Promise<ResolvedPayslip | null> {
    const [emp] = await this.db
      .select({ id: employees.id, fullName: employees.fullName, email: employees.email })
      .from(employees)
      .where(eq(employees.email, email))
      .limit(1);
    if (!emp) return null;

    const conds = [
      eq(payslips.employeeId, emp.id),
      inArray(payRuns.status, [...VISIBLE_STATUSES]),
      ...(period ? [eq(payRuns.period, period)] : []),
    ];

    const [slip] = await this.db
      .select({
        id: payslips.id,
        period: payRuns.period,
        currency: payslips.currency,
        grossEncrypted: payslips.grossEncrypted,
        totalDeductionsEncrypted: payslips.totalDeductionsEncrypted,
        totalEmployerCostEncrypted: payslips.totalEmployerCostEncrypted,
        netPayEncrypted: payslips.netPayEncrypted,
        keyId: payslips.keyId,
        countryCode: payRuns.countryCode,
      })
      .from(payslips)
      .innerJoin(payRuns, eq(payslips.payRunId, payRuns.id))
      .where(and(...conds))
      .orderBy(desc(payRuns.period))
      .limit(1);

    if (!slip) return null;

    const lineRows = await this.db
      .select({
        componentCode: payslipLines.componentCode,
        kind: payslipLines.kind,
        amountEncrypted: payslipLines.amountEncrypted,
        keyId: payslipLines.keyId,
        name: payrollComponents.name,
      })
      .from(payslipLines)
      .innerJoin(
        payrollComponents,
        and(
          eq(payrollComponents.code, payslipLines.componentCode),
          eq(payrollComponents.countryCode, slip.countryCode),
        ),
      )
      .where(eq(payslipLines.payslipId, slip.id))
      .orderBy(asc(payslipLines.displayOrder));

    const [grossEarnings, totalDeductions, totalEmployerCost, netPay] = await Promise.all([
      this.crypto.decryptNumber('payslip', slip.grossEncrypted, slip.keyId),
      this.crypto.decryptNumber('payslip', slip.totalDeductionsEncrypted, slip.keyId),
      this.crypto.decryptNumber('payslip', slip.totalEmployerCostEncrypted, slip.keyId),
      this.crypto.decryptNumber('payslip', slip.netPayEncrypted, slip.keyId),
    ]);

    const lines = await Promise.all(
      lineRows.map(async (l) => ({
        code: l.componentCode,
        name: l.name,
        kind: l.kind as ResolvedPayslip['lines'][number]['kind'],
        amount: await this.crypto.decryptNumber('payslip', l.amountEncrypted, l.keyId),
      })),
    );

    return {
      payslipId: slip.id,
      period: slip.period,
      currency: slip.currency,
      employeeId: emp.id,
      employeeName: emp.fullName,
      email: emp.email,
      grossEarnings,
      totalDeductions,
      totalEmployerCost,
      netPay,
      lines,
    };
  }
}
