import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ExchangeRateService } from '@/hr/exchange-rate.service';

/**
 * Daily auto-fetch of FX rates for all supported directed pairs.
 *
 * Persists into `exchange_rates` with `source = 'auto'` and a system actor
 * id so manual admin rows can be distinguished. Gated on `ENABLE_CRON=true`
 * to mirror the other cron services in this codebase (avoids duplicate work
 * across horizontally-scaled instances).
 */
@Injectable()
export class ExchangeRateAutoFetchService {
  private readonly logger = new Logger(ExchangeRateAutoFetchService.name);

  constructor(private readonly exchangeRateService: ExchangeRateService) {}

  /** Run every day at 02:30 server time, just after midnight. */
  @Cron('30 2 * * *', { name: 'auto-fx-fetch' })
  async runDaily(): Promise<void> {
    if (process.env.ENABLE_CRON !== 'true') return;
    try {
      const result = await this.exchangeRateService.fetchAndPersistDaily();
      this.logger.log(
        { event: 'auto_fx_persist', ...result },
        `persisted ${result.persisted} FX rate(s) for ${result.asOfDate}`,
      );
    } catch (err) {
      this.logger.error({ err }, 'auto FX fetch failed');
    }
  }
}
