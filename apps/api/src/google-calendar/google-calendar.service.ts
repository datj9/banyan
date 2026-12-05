import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { google, type calendar_v3 } from 'googleapis';
import { readFileSync } from 'node:fs';
import type { CalendarEvent, WatchResponse } from '@/google-calendar/google-calendar.types';
import { OutboundAuditService } from '@/llm/outbound-audit.service';

/**
 * Low-level wrapper around Google Calendar API v3.
 * Uses a service account with domain-wide delegation to impersonate employees.
 */
@Injectable()
export class GoogleCalendarService {
  private readonly logger = new Logger(GoogleCalendarService.name);
  private readonly serviceAccountKey: { client_email: string; private_key: string } | null;
  private readonly calendarScopes = ['https://www.googleapis.com/auth/calendar'];

  constructor(
    @Inject(ConfigService) private readonly config: ConfigService,
    private readonly audit: OutboundAuditService,
  ) {
    const keyPath = this.config.get<string>('GOOGLE_SERVICE_ACCOUNT_KEY_PATH');
    if (keyPath) {
      try {
        const raw = readFileSync(keyPath, 'utf-8');
        this.serviceAccountKey = JSON.parse(raw) as {
          client_email: string;
          private_key: string;
        };
      } catch (error: unknown) {
        this.logger.warn({ error }, 'Failed to load service account key — calendar sync disabled');
        this.serviceAccountKey = null;
      }
    } else {
      this.serviceAccountKey = null;
    }
  }

  isConfigured(): boolean {
    return this.serviceAccountKey !== null;
  }

  /**
   * Get an authenticated Calendar API client impersonating the given user.
   */
  private getCalendarClient(impersonateEmail: string): calendar_v3.Calendar {
    if (!this.serviceAccountKey) {
      throw new Error('Google Calendar service account not configured');
    }

    const auth = new google.auth.JWT({
      email: this.serviceAccountKey.client_email,
      key: this.serviceAccountKey.private_key,
      scopes: this.calendarScopes,
      subject: impersonateEmail,
    });

    return google.calendar({ version: 'v3', auth });
  }

  /**
   * Create an all-day event on the employee's primary calendar.
   * Google all-day events use date (not dateTime), and endDate is exclusive
   * (a 1-day event on Jan 5 has start=Jan 5, end=Jan 6).
   */
  async createAllDayEvent(
    calendarId: string,
    summary: string,
    startDate: string,
    endDateExclusive: string,
    description?: string,
    attendees?: Array<{ email: string }>,
    sendUpdates: 'all' | 'externalOnly' | 'none' = 'none',
  ): Promise<string> {
    const startedAt = Date.now();
    const calendar = this.getCalendarClient(calendarId);

    const requestBody: calendar_v3.Schema$Event = {
      summary,
      description,
      start: { date: startDate },
      end: { date: endDateExclusive },
      transparency: 'opaque',
      // Tag the event so webhooks can recognise our own events
      extendedProperties: {
        private: { hrPortalManaged: 'true' },
      },
    };

    // Only include attendees when non-empty (per requirements)
    if (attendees && attendees.length > 0) {
      requestBody.attendees = attendees;
    }

    try {
      const response = await calendar.events.insert({
        calendarId: 'primary',
        sendUpdates,
        requestBody,
      });

      const eventId = response.data.id;
      if (!eventId) throw new Error('Google Calendar returned no event ID');

      await this.audit.recordSuccess({
        provider: 'google-calendar',
        operation: 'calendar.events.insert',
        actorUserId: null,
        latencyMs: Date.now() - startedAt,
        httpStatus: 200,
        metadata: { calendarId },
      });

      this.logger.log({ calendarId, eventId, summary }, 'Created calendar event');
      return eventId;
    } catch (error) {
      await this.audit.recordFailure({
        provider: 'google-calendar',
        operation: 'calendar.events.insert',
        actorUserId: null,
        latencyMs: Date.now() - startedAt,
        error,
        metadata: { calendarId },
      });
      throw error;
    }
  }

  /**
   * Delete a calendar event. Silently succeeds if the event is already gone.
   */
  async deleteEvent(calendarId: string, eventId: string): Promise<void> {
    const startedAt = Date.now();
    const calendar = this.getCalendarClient(calendarId);
    try {
      await calendar.events.delete({ calendarId: 'primary', eventId });
      await this.audit.recordSuccess({
        provider: 'google-calendar',
        operation: 'calendar.events.delete',
        actorUserId: null,
        latencyMs: Date.now() - startedAt,
        httpStatus: 204,
        metadata: { calendarId, eventId },
      });
      this.logger.log({ calendarId, eventId }, 'Deleted calendar event');
    } catch (error: unknown) {
      const status = (error as { code?: number }).code;
      if (status === 404 || status === 410) {
        await this.audit.recordSuccess({
          provider: 'google-calendar',
          operation: 'calendar.events.delete',
          actorUserId: null,
          latencyMs: Date.now() - startedAt,
          httpStatus: status,
          metadata: { calendarId, eventId, alreadyGone: true },
        });
        this.logger.warn({ calendarId, eventId }, 'Event already deleted/gone');
        return;
      }
      await this.audit.recordFailure({
        provider: 'google-calendar',
        operation: 'calendar.events.delete',
        actorUserId: null,
        latencyMs: Date.now() - startedAt,
        error,
        metadata: { calendarId, eventId },
      });
      throw error;
    }
  }

  /**
   * Fetch a single event by ID.
   */
  async getEvent(calendarId: string, eventId: string): Promise<CalendarEvent | null> {
    const startedAt = Date.now();
    const calendar = this.getCalendarClient(calendarId);
    try {
      const response = await calendar.events.get({ calendarId: 'primary', eventId });
      await this.audit.recordSuccess({
        provider: 'google-calendar',
        operation: 'calendar.events.get',
        actorUserId: null,
        latencyMs: Date.now() - startedAt,
        httpStatus: 200,
        metadata: { calendarId, eventId },
      });
      return mapGoogleEvent(response.data);
    } catch (error: unknown) {
      const status = (error as { code?: number }).code;
      if (status === 404 || status === 410) {
        await this.audit.recordSuccess({
          provider: 'google-calendar',
          operation: 'calendar.events.get',
          actorUserId: null,
          latencyMs: Date.now() - startedAt,
          httpStatus: status,
          metadata: { calendarId, eventId, notFound: true },
        });
        return null;
      }
      await this.audit.recordFailure({
        provider: 'google-calendar',
        operation: 'calendar.events.get',
        actorUserId: null,
        latencyMs: Date.now() - startedAt,
        error,
        metadata: { calendarId, eventId },
      });
      throw error;
    }
  }

  /**
   * List events that changed since the last sync. On first call pass no
   * syncToken to get a full list + initial token. Subsequent calls with the
   * token return only changes (created/updated/deleted).
   */
  async listChangedEvents(
    calendarId: string,
    syncToken?: string,
  ): Promise<{ events: calendar_v3.Schema$Event[]; nextSyncToken: string }> {
    const startedAt = Date.now();
    const calendar = this.getCalendarClient(calendarId);

    const params: calendar_v3.Params$Resource$Events$List = {
      calendarId: 'primary',
      singleEvents: true,
      maxResults: 100,
    };

    if (syncToken) {
      params.syncToken = syncToken;
    } else {
      // First sync: only look at events from today onwards
      params.timeMin = new Date().toISOString();
    }

    try {
      const response = await calendar.events.list(params);
      await this.audit.recordSuccess({
        provider: 'google-calendar',
        operation: 'calendar.events.list',
        actorUserId: null,
        latencyMs: Date.now() - startedAt,
        httpStatus: 200,
        metadata: {
          calendarId,
          syncTokenPresent: !!syncToken,
          resultCount: response.data.items?.length ?? 0,
        },
      });
      return {
        events: response.data.items ?? [],
        nextSyncToken: response.data.nextSyncToken ?? '',
      };
    } catch (error: unknown) {
      const status = (error as { code?: number }).code;
      // 410 = sync token expired — do a full sync
      if (status === 410) {
        // Record the expired token as a successful call before retrying
        await this.audit.recordSuccess({
          provider: 'google-calendar',
          operation: 'calendar.events.list',
          actorUserId: null,
          latencyMs: Date.now() - startedAt,
          httpStatus: status,
          metadata: { calendarId, syncTokenExpired: true, resultCount: 0 },
        });
        this.logger.warn({ calendarId }, 'Sync token expired, performing full sync');
        return this.listChangedEvents(calendarId); // retry without token
      }
      await this.audit.recordFailure({
        provider: 'google-calendar',
        operation: 'calendar.events.list',
        actorUserId: null,
        latencyMs: Date.now() - startedAt,
        error,
        metadata: { calendarId, syncTokenPresent: !!syncToken },
      });
      throw error;
    }
  }

  /**
   * Register a push notification channel for a calendar.
   * Google will POST to webhookUrl whenever events change.
   */
  async watchCalendar(
    calendarId: string,
    channelId: string,
    token: string,
    webhookUrl: string,
  ): Promise<WatchResponse> {
    const startedAt = Date.now();
    const calendar = this.getCalendarClient(calendarId);

    try {
      const response = await calendar.events.watch({
        calendarId: 'primary',
        requestBody: {
          id: channelId,
          type: 'web_hook',
          address: webhookUrl,
          token,
          params: { ttl: '604800' }, // 7 days in seconds
        },
      });

      const resourceId = response.data.resourceId;
      const expiration = response.data.expiration;
      if (!resourceId || !expiration) {
        throw new Error('Google Calendar watch returned incomplete response');
      }

      await this.audit.recordSuccess({
        provider: 'google-calendar',
        operation: 'calendar.events.watch',
        actorUserId: null,
        latencyMs: Date.now() - startedAt,
        httpStatus: 200,
        metadata: { calendarId, channelId, resourceId },
      });

      this.logger.log({ calendarId, channelId, resourceId }, 'Watch channel created');
      return {
        channelId,
        resourceId,
        expiration: new Date(Number(expiration)),
      };
    } catch (error) {
      await this.audit.recordFailure({
        provider: 'google-calendar',
        operation: 'calendar.events.watch',
        actorUserId: null,
        latencyMs: Date.now() - startedAt,
        error,
        metadata: { calendarId, channelId },
      });
      throw error;
    }
  }

  /**
   * Stop an existing push notification channel.
   */
  async stopChannel(channelId: string, resourceId: string, calendarId: string): Promise<void> {
    const startedAt = Date.now();
    const calendar = this.getCalendarClient(calendarId);
    try {
      await calendar.channels.stop({
        requestBody: { id: channelId, resourceId },
      });
      await this.audit.recordSuccess({
        provider: 'google-calendar',
        operation: 'calendar.channels.stop',
        actorUserId: null,
        latencyMs: Date.now() - startedAt,
        httpStatus: 204,
        metadata: { channelId, resourceId },
      });
      this.logger.log({ channelId, resourceId }, 'Stopped watch channel');
    } catch (error: unknown) {
      const status = (error as { code?: number }).code;
      if (status === 404) {
        await this.audit.recordSuccess({
          provider: 'google-calendar',
          operation: 'calendar.channels.stop',
          actorUserId: null,
          latencyMs: Date.now() - startedAt,
          httpStatus: status,
          metadata: { channelId, resourceId, alreadyStopped: true },
        });
        this.logger.warn({ channelId }, 'Channel already stopped');
        return;
      }
      await this.audit.recordFailure({
        provider: 'google-calendar',
        operation: 'calendar.channels.stop',
        actorUserId: null,
        latencyMs: Date.now() - startedAt,
        error,
        metadata: { channelId, resourceId },
      });
      throw error;
    }
  }
}

function mapGoogleEvent(event: calendar_v3.Schema$Event): CalendarEvent {
  return {
    eventId: event.id ?? '',
    summary: event.summary ?? '',
    startDate: event.start?.date ?? event.start?.dateTime?.slice(0, 10) ?? '',
    endDate: event.end?.date ?? event.end?.dateTime?.slice(0, 10) ?? '',
    description: event.description ?? undefined,
    status: event.status ?? undefined,
  };
}
