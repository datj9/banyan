import { Controller, Post, Headers, HttpCode, Logger } from '@nestjs/common';
import { ApiTags, ApiExcludeEndpoint } from '@nestjs/swagger';
import { GoogleCalendarSyncService } from '@/google-calendar/google-calendar-sync.service';

/**
 * Receives Google Calendar push notifications.
 *
 * This endpoint is intentionally unauthenticated (no JwtAuthGuard) because
 * Google's push notification system cannot send Bearer tokens. Instead we
 * validate the X-Goog-Channel-Token header against the secret stored in our
 * database when the channel was created.
 */
@ApiTags('google-calendar')
@Controller('google-calendar')
export class GoogleCalendarWebhookController {
  private readonly logger = new Logger(GoogleCalendarWebhookController.name);

  constructor(private readonly syncService: GoogleCalendarSyncService) {}

  @Post('webhook')
  @HttpCode(200)
  @ApiExcludeEndpoint() // hide from Swagger — not user-facing
  async handleWebhook(
    @Headers('x-goog-channel-id') channelId?: string,
    @Headers('x-goog-resource-id') resourceId?: string,
    @Headers('x-goog-resource-state') resourceState?: string,
    @Headers('x-goog-channel-token') channelToken?: string,
  ): Promise<void> {
    // Google expects a fast 200 response. Log and process.
    if (!channelId || !resourceId || !resourceState) {
      this.logger.warn('Webhook missing required headers');
      return;
    }

    this.logger.debug({ channelId, resourceId, resourceState }, 'Google Calendar webhook received');

    await this.syncService.handleIncomingWebhook({
      channelId,
      resourceId,
      resourceState,
      channelToken: channelToken ?? '',
    });
  }
}
