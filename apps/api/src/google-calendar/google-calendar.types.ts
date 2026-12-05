export interface CalendarEvent {
  eventId: string;
  summary: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD (exclusive for all-day events in Google)
  description?: string;
  status?: string;
}

export interface WatchResponse {
  channelId: string;
  resourceId: string;
  expiration: Date;
}

export interface IncomingWebhookHeaders {
  channelId: string;
  resourceId: string;
  resourceState: string; // 'sync' | 'exists' | 'not_exists'
  channelToken: string;
}

export type SyncDirection = 'leave_to_calendar' | 'calendar_to_leave';
export type LeaveSourceType = 'portal' | 'google_calendar';
