import { Inject, Injectable } from '@nestjs/common';
import { DB, type Db } from '@/db/db.module';
import { businessTravelRequests, travelBreakdownItems } from '@/db/schema';
import { CreateTravelDto } from '@/hr/dto';
import { ensureEmployee } from '@/hr/employee-context';
import { WorkflowService } from '@/workflow/workflow.service';
import { OpenExchangeRatesFxService } from '@/hr/openexchangerates-fx.service';
import { homeCurrency } from '@/hr/fx-converter';
import {
  convertTravelAmount,
  sumBreakdownInTripCurrency,
  todayIsoDate,
} from '@/hr/travel-fx-helpers';
import type { AuthedRequest } from '@/common/effective-roles';

@Injectable()
export class TravelCreateService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly wf: WorkflowService,
    private readonly oxrFx: OpenExchangeRatesFxService,
  ) {}

  async create(req: AuthedRequest, dto: CreateTravelDto) {
    const emp = await ensureEmployee(this.db, req.user.email);
    const tripCurrency = dto.currency ?? 'IDR';
    const payoutCurrency = dto.payoutCurrency ?? emp.salaryCurrency ?? tripCurrency;
    const homeCcy = homeCurrency(emp.countryCode);
    const asOfDate = todayIsoDate();

    let originalAmount: number;
    if (dto.originalAmount && dto.originalAmount > 0) {
      originalAmount = dto.originalAmount;
    } else if (dto.breakdownItems && dto.breakdownItems.length > 0) {
      originalAmount = await sumBreakdownInTripCurrency({
        db: this.db,
        breakdownItems: dto.breakdownItems,
        tripCurrency,
        asOfDate,
        fallbackService: this.oxrFx,
      });
    } else {
      originalAmount = 0;
    }

    const convertedResult = homeCcy
      ? await convertTravelAmount({
          db: this.db,
          amount: originalAmount,
          fromCurrency: tripCurrency,
          toCurrency: homeCcy,
          asOfDate,
          fallbackService: this.oxrFx,
        })
      : null;
    const payoutResult = await convertTravelAmount({
      db: this.db,
      amount: originalAmount,
      fromCurrency: tripCurrency,
      toCurrency: payoutCurrency,
      asOfDate,
      fallbackService: this.oxrFx,
    });

    const [row] = await this.db
      .insert(businessTravelRequests)
      .values({
        employeeId: emp.id,
        destination: dto.destination,
        isInternational: dto.isInternational ?? false,
        startDate: new Date(dto.startDate),
        endDate: new Date(dto.endDate),
        kmEstimate: dto.kmEstimate,
        currency: tripCurrency,
        originalAmount: String(originalAmount),
        originalCurrency: tripCurrency,
        convertedAmount: convertedResult ? String(convertedResult.convertedAmount) : null,
        convertedCurrency: homeCcy,
        exchangeRateId: convertedResult?.exchangeRateId ?? null,
        payoutAmount: String(payoutResult.convertedAmount),
        payoutCurrency,
        status: 'pending',
      })
      .returning();

    if (row?.id && dto.breakdownItems && dto.breakdownItems.length > 0) {
      await this.db.insert(travelBreakdownItems).values(
        dto.breakdownItems.map((item, index) => ({
          tripId: row.id,
          category: item.category,
          description: item.description ?? null,
          itemDate: item.itemDate ? item.itemDate : null,
          amount: String(item.amount),
          currency: item.currency,
          position: index,
        })),
      );
    }

    const instance = await this.wf.startInstance({
      requestType: 'travel',
      subjectId: row!.id,
      submittedByEmployeeId: emp.id,
      context: {
        destination: dto.destination,
        isInternational: dto.isInternational ?? false,
        km: dto.kmEstimate ?? 0,
      },
    });
    return { trip: row, workflowInstanceId: instance.instanceId };
  }
}
