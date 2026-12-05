import { BadRequestException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { claimCategories, reimbursementClaims } from '@/db/schema';
import { CreateClaimDto } from '@/hr/dto';
import { ensureEmployee } from '@/hr/employee-context';
import { WorkflowService } from '@/workflow/workflow.service';
import { convertAmount, homeCurrency, REIMBURSEMENT_CURRENCIES } from '@/hr/fx-converter';
import { OpenExchangeRatesFxService } from '@/hr/openexchangerates-fx.service';
import { StructuredHttpException } from '@/common/errors/structured-http.exception';
import { REIMB_ERROR_CODES } from '@/common/errors/reimbursement-error-codes';
import type { AuthedRequest } from '@/common/effective-roles';

@Injectable()
export class ReimbursementCreateService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly wf: WorkflowService,
    private readonly oxrFx: OpenExchangeRatesFxService,
  ) {}

  async create(req: AuthedRequest, dto: CreateClaimDto) {
    const emp = await ensureEmployee(this.db, req.user.email);
    const [cat] = await this.db
      .select({ code: claimCategories.code })
      .from(claimCategories)
      .where(and(eq(claimCategories.code, dto.category), eq(claimCategories.active, true)))
      .limit(1);
    if (!cat) throw new BadRequestException(`unknown or archived category "${dto.category}"`);

    const resolvedHomeCurrency = homeCurrency(emp.countryCode);
    if (resolvedHomeCurrency === null) {
      throw new StructuredHttpException({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        error: 'Unprocessable Entity',
        message: `No home currency configured for country code "${emp.countryCode}". Contact HR admin.`,
        code: REIMB_ERROR_CODES.HOME_CURRENCY_UNRESOLVED,
        params: { countryCode: emp.countryCode },
      });
    }

    const originalCurrency = dto.currency ?? resolvedHomeCurrency;
    if (!(REIMBURSEMENT_CURRENCIES as readonly string[]).includes(originalCurrency)) {
      throw new StructuredHttpException({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        error: 'Unprocessable Entity',
        message: `Currency "${originalCurrency}" is not supported. Use IDR, USD, or VND.`,
        code: REIMB_ERROR_CODES.CURRENCY_NOT_SUPPORTED,
        params: { currency: originalCurrency },
      });
    }

    const toCurrency = resolvedHomeCurrency;
    const claimDate = dto.claimDate ?? new Date().toISOString().slice(0, 10);

    return this.db.transaction(async (tx) => {
      const txDb = tx as unknown as Db;

      const fxResult = await convertAmount(
        txDb,
        dto.amountIdr,
        originalCurrency,
        toCurrency,
        claimDate,
        { fallbackService: this.oxrFx },
      );
      const workflowAmount = await convertAmount(
        txDb,
        fxResult.convertedAmount,
        toCurrency,
        'IDR',
        claimDate,
        { fallbackService: this.oxrFx },
      );
      const resolvedPayoutCurrency = dto.payoutCurrency ?? toCurrency;
      const payoutResult = await convertAmount(
        txDb,
        dto.amountIdr,
        originalCurrency,
        resolvedPayoutCurrency,
        claimDate,
        { fallbackService: this.oxrFx },
      );

      const month = claimDate.slice(0, 7);
      const baseValues = {
        employeeId: emp.id,
        category: dto.category,
        amountIdr: String(dto.amountIdr),
        currency: originalCurrency,
        description: dto.description,
        costCenterId: dto.costCenterId,
        vendor: dto.vendor ?? dto.merchant,
        claimDate,
        rawOcrText: dto.rawOcrText,
        ocrConfidence: dto.ocrConfidence != null ? String(dto.ocrConfidence) : null,
        ocrSource: dto.ocrSource,
        requiresReview: dto.requiresReview ?? false,
        month,
        originalCurrency,
        originalAmount: String(dto.amountIdr),
        convertedCurrency: toCurrency,
        convertedAmount: String(fxResult.convertedAmount),
        exchangeRateId: fxResult.exchangeRateId,
        payoutAmount: String(payoutResult.convertedAmount),
        payoutCurrency: resolvedPayoutCurrency,
        workflowAmount: String(workflowAmount.convertedAmount),
        workflowCurrency: 'IDR',
      };

      if (dto.isDraft === true) {
        const [row] = await txDb
          .insert(reimbursementClaims)
          .values({ ...baseValues, status: 'draft' })
          .returning();
        return { claim: row, workflowInstanceId: null };
      }

      const [row] = await txDb
        .insert(reimbursementClaims)
        .values({ ...baseValues, status: 'pending' })
        .returning();
      const instance = await this.wf.startInstance({
        requestType: 'reimbursement',
        subjectId: row!.id,
        submittedByEmployeeId: emp.id,
        context: {
          amountIdr: Math.round(workflowAmount.convertedAmount),
          category: dto.category,
        },
      });
      return { claim: row, workflowInstanceId: instance.instanceId };
    });
  }
}
