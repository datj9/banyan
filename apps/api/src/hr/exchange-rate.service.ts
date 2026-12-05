import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { exchangeRates, salaryAccessLog } from '@/db/schema';
import { REIMBURSEMENT_CURRENCIES } from '@/hr/fx-converter';
import { OpenExchangeRatesFxService } from '@/hr/openexchangerates-fx.service';

export const SYSTEM_EXCHANGE_RATE_ACTOR_ID = '00000000-0000-0000-0000-000000000000';

export interface ExchangeRateInput {
  fromCurrency: string;
  toCurrency: string;
  rate: number;
  effectiveDate: string;
}

export interface ExchangeRateUpdateInput {
  fromCurrency?: string;
  toCurrency?: string;
  rate?: number;
  effectiveDate?: string;
}

export interface ExchangeRateListFilters {
  fromCurrency?: string;
  toCurrency?: string;
  effectiveDate?: string;
}

@Injectable()
export class ExchangeRateService {
  private readonly logger = new Logger(ExchangeRateService.name);
  private readonly currencies = REIMBURSEMENT_CURRENCIES;

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly oxrFx: OpenExchangeRatesFxService,
  ) {}

  async list(filters: ExchangeRateListFilters = {}) {
    const conditions = [
      filters.fromCurrency ? eq(exchangeRates.fromCurrency, filters.fromCurrency) : undefined,
      filters.toCurrency ? eq(exchangeRates.toCurrency, filters.toCurrency) : undefined,
      filters.effectiveDate ? eq(exchangeRates.effectiveDate, filters.effectiveDate) : undefined,
    ].filter(Boolean) as Array<ReturnType<typeof eq>>;

    const query = this.db.select().from(exchangeRates);
    const rows = conditions.length
      ? await query.where(and(...conditions)).orderBy(desc(exchangeRates.effectiveDate))
      : await query.orderBy(desc(exchangeRates.effectiveDate));
    return { exchangeRates: rows };
  }

  async upsertManual(actorId: string, dto: ExchangeRateInput, ip?: string | null) {
    this.validatePair(dto.fromCurrency, dto.toCurrency);
    const [existing] = await this.db
      .select({ rate: exchangeRates.rate })
      .from(exchangeRates)
      .where(
        and(
          eq(exchangeRates.fromCurrency, dto.fromCurrency),
          eq(exchangeRates.toCurrency, dto.toCurrency),
          eq(exchangeRates.effectiveDate, dto.effectiveDate),
        ),
      )
      .limit(1);

    const row = await this.upsertRate({ ...dto, source: 'manual', actorId });
    await this.audit(actorId, existing ? 'update_rate' : 'create_rate', dto, ip);
    return { exchangeRate: row, previousRate: existing?.rate ?? null };
  }

  async updateManual(
    id: string,
    actorId: string,
    dto: ExchangeRateUpdateInput,
    ip?: string | null,
  ) {
    const [existing] = await this.db
      .select()
      .from(exchangeRates)
      .where(eq(exchangeRates.id, id))
      .limit(1);
    if (!existing) return null;
    const next: ExchangeRateInput = {
      fromCurrency: dto.fromCurrency ?? existing.fromCurrency,
      toCurrency: dto.toCurrency ?? existing.toCurrency,
      rate: dto.rate ?? Number(existing.rate),
      effectiveDate: dto.effectiveDate ?? existing.effectiveDate,
    };
    this.validatePair(next.fromCurrency, next.toCurrency);
    const [row] = await this.db
      .update(exchangeRates)
      .set({
        fromCurrency: next.fromCurrency,
        toCurrency: next.toCurrency,
        rate: String(next.rate),
        effectiveDate: next.effectiveDate,
        source: 'manual',
        createdBy: actorId,
        updatedAt: new Date(),
      })
      .where(eq(exchangeRates.id, id))
      .returning();
    await this.audit(actorId, 'update_rate', next, ip);
    return { exchangeRate: row, previousRate: existing.rate };
  }

  async remove(id: string, actorId: string, ip?: string | null) {
    const [existing] = await this.db
      .select()
      .from(exchangeRates)
      .where(eq(exchangeRates.id, id))
      .limit(1);
    if (!existing) return null;
    const [deleted] = await this.db
      .delete(exchangeRates)
      .where(eq(exchangeRates.id, id))
      .returning();
    await this.audit(
      actorId,
      'delete_rate',
      {
        fromCurrency: existing.fromCurrency,
        toCurrency: existing.toCurrency,
        effectiveDate: existing.effectiveDate,
        rate: Number(existing.rate),
      },
      ip,
    );
    return { exchangeRate: deleted };
  }

  async fetchPairRate(args: {
    fromCurrency: string;
    toCurrency: string;
    asOfDate: string;
  }): Promise<{ fromCurrency: string; toCurrency: string; asOfDate: string; rate: number }> {
    this.validatePair(args.fromCurrency, args.toCurrency);
    const live = await this.oxrFx.getHistoricalRate(
      args.fromCurrency,
      args.toCurrency,
      args.asOfDate,
    );
    if (!live) {
      throw new BadRequestException(
        `OpenExchangeRates returned no rate for ${args.fromCurrency}→${args.toCurrency} on ${args.asOfDate}`,
      );
    }
    return {
      fromCurrency: args.fromCurrency,
      toCurrency: args.toCurrency,
      asOfDate: args.asOfDate,
      rate: Number(live.rate),
    };
  }

  async fetchAndPersistPair(
    actorId: string,
    args: { fromCurrency: string; toCurrency: string; asOfDate: string },
    ip?: string | null,
  ) {
    const preview = await this.fetchPairRate(args);
    const [existing] = await this.db
      .select({ rate: exchangeRates.rate })
      .from(exchangeRates)
      .where(
        and(
          eq(exchangeRates.fromCurrency, args.fromCurrency),
          eq(exchangeRates.toCurrency, args.toCurrency),
          eq(exchangeRates.effectiveDate, args.asOfDate),
        ),
      )
      .limit(1);

    const row = await this.upsertRate({
      fromCurrency: args.fromCurrency,
      toCurrency: args.toCurrency,
      effectiveDate: args.asOfDate,
      rate: preview.rate,
      source: 'openexchangerates',
      actorId,
    });
    await this.audit(
      actorId,
      existing ? 'update_rate_from_oxr' : 'create_rate_from_oxr',
      {
        fromCurrency: args.fromCurrency,
        toCurrency: args.toCurrency,
        rate: preview.rate,
        effectiveDate: args.asOfDate,
      },
      ip,
    );
    return { exchangeRate: row, previousRate: existing?.rate ?? null, rate: preview.rate };
  }

  async fetchAndPersistDaily(asOfDate = new Date().toISOString().slice(0, 10)) {
    let persisted = 0;
    const failures: Array<{ fromCurrency: string; toCurrency: string }> = [];
    for (const fromCurrency of this.currencies) {
      for (const toCurrency of this.currencies) {
        if (fromCurrency === toCurrency) continue;
        const live = await this.oxrFx.getHistoricalRate(fromCurrency, toCurrency, asOfDate);
        if (!live) {
          failures.push({ fromCurrency, toCurrency });
          continue;
        }
        await this.upsertRate({
          fromCurrency,
          toCurrency,
          effectiveDate: asOfDate,
          rate: Number(live.rate),
          source: 'auto',
          actorId: SYSTEM_EXCHANGE_RATE_ACTOR_ID,
        });
        persisted += 1;
      }
    }
    if (failures.length) this.logger.warn({ failures, asOfDate }, 'auto FX persist had failures');
    return { asOfDate, persisted, failures };
  }

  private async upsertRate(input: ExchangeRateInput & { source: string; actorId: string }) {
    const [row] = await this.db
      .insert(exchangeRates)
      .values({
        fromCurrency: input.fromCurrency,
        toCurrency: input.toCurrency,
        rate: String(input.rate),
        effectiveDate: input.effectiveDate,
        source: input.source,
        createdBy: input.actorId,
      })
      .onConflictDoUpdate({
        target: [exchangeRates.fromCurrency, exchangeRates.toCurrency, exchangeRates.effectiveDate],
        set: {
          rate: String(input.rate),
          source: input.source,
          createdBy: input.actorId,
          updatedAt: new Date(),
        },
      })
      .returning();
    return row;
  }

  private validatePair(fromCurrency: string, toCurrency: string) {
    if (!(this.currencies as readonly string[]).includes(fromCurrency)) {
      throw new BadRequestException(`unsupported fromCurrency "${fromCurrency}"`);
    }
    if (!(this.currencies as readonly string[]).includes(toCurrency)) {
      throw new BadRequestException(`unsupported toCurrency "${toCurrency}"`);
    }
    if (fromCurrency === toCurrency)
      throw new BadRequestException('fromCurrency and toCurrency must differ');
  }

  private async audit(actorId: string, action: string, dto: ExchangeRateInput, ip?: string | null) {
    await this.db.insert(salaryAccessLog).values({
      actorId,
      employeeId: actorId,
      fieldName: 'exchange_rate',
      action,
      reasonCode: `${dto.fromCurrency}_${dto.toCurrency}_${dto.effectiveDate}`,
      ip: ip ?? null,
    });
  }
}
