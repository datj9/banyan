import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { GoogleCalendarSyncService } from '@/google-calendar/google-calendar-sync.service';

@Injectable()
export class GoogleCalendarCron {
  private readonly logger = new Logger(GoogleCalendarCron.name);

  constructor(private readonly syncService: GoogleCalendarSyncService) {}

  /**
   * Renew push notification channels that expire within the next 6 hours.
   * Runs every 4 hours, guarded by ENABLE_CRON.
   */
  @Cron('0 */4 * * *', { name: 'calendar-channel-renewal' })
  async renewChannels(): Promise<void> {
    if (!this.shouldRun()) return;
    try {
      const result = await this.syncService.renewExpiringChannels();
      if (result.renewed > 0 || result.errors > 0) {
        this.logger.log(result, 'Calendar channel renewal completed');
      }
    } catch (error: unknown) {
      this.logger.error({ error }, 'Calendar channel renewal failed');
    }
  }

  private shouldRun(): boolean {
    return process.env.ENABLE_CRON === 'true';
  }
}
