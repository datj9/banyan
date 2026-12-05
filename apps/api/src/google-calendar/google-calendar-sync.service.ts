import { Injectable, Inject, Logger, forwardRef } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { eq, and, lte, asc } from 'drizzle-orm';
import { ConfigService } from '@nestjs/config';
import { DB, type Db } from '@/db/db.module';
import {
  calendarSyncMappings,
  calendarPushChannels,
  leaveRequests,
  employees,
  calendarSyncEmployeeStatus,
  calendarSyncGuests,
} from '@/db/schema';
import { WorkflowService } from '@/workflow/workflow.service';
import { LeaveAuditService } from '@/hr/leave-audit.service';
import { requestedDays, type DayPortion } from '@/hr/leave-accrual';
import { GoogleCalendarService } from '@/google-calendar/google-calendar.service';
import type { IncomingWebhookHeaders } from '@/google-calendar/google-calendar.types';
import type { calendar_v3 } from 'googleapis';

interface LeaveRow {
  id: string;
  employeeId: string;
  leaveType: string;
  startDate: Date;
  endDate: Date;
  dayPortion: string;
  sourceType: string;
}

interface EmployeeRow {
  id: string;
  email: string;
  fullName: string;
}

const LEAVE_KEYWORD_DEFAULT = 'Leave';

type EmployeeSyncStatus = 'not_configured' | 'pending' | 'active' | 'failed' | 'disabled';

export interface EmployeeSyncResult {
  employeeId: string;
  email: string;
  status: Extract<EmployeeSyncStatus, 'not_configured' | 'active' | 'failed'>;
  channelId: string | null;
  error: string | null;
}

/**
 * Orchestrates bidirectional sync between leave requests and Google Calendar.
 *
 * Direction 1 — Leave → Calendar:
 *   On approval, create an all-day event. On cancel/reject, delete it.
 *   Skipped when sourceType='google_calendar' (event already exists).
 *
 * Direction 2 — Calendar → Leave:
 *   On webhook, detect new events containing "Leave" in the title.
 *   Create a leave request with sourceType='google_calendar'.
 *   Skipped when event was created by us (hrPortalManaged property).
 */
@Injectable()
export class GoogleCalendarSyncService {
  private readonly logger = new Logger(GoogleCalendarSyncService.name);
  private readonly leaveKeyword: string;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(GoogleCalendarService) private readonly calendar: GoogleCalendarService,
    @Inject(forwardRef(() => WorkflowService)) private readonly workflow: WorkflowService,
    @Inject(LeaveAuditService) private readonly audit: LeaveAuditService,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {
    this.leaveKeyword = this.config.get('GOOGLE_CALENDAR_LEAVE_KEYWORD') ?? LEAVE_KEYWORD_DEFAULT;
  }

  // ── Direction 1: Leave → Calendar ────────────────────────────────────────

  /**
   * Called after a leave request is approved. Creates a Google Calendar event
   * unless the leave originated from a calendar event (loop prevention).
   */
  async onLeaveApproved(leave: LeaveRow, employee: EmployeeRow): Promise<void> {
    if (!this.calendar.isConfigured()) return;

    // Loop prevention: don't create an event for a leave that came FROM calendar
    if (leave.sourceType === 'google_calendar') {
      this.logger.debug(
        { leaveId: leave.id },
        'Skipping calendar event — originated from calendar',
      );
      return;
    }

    // Idempotency: already synced?
    const [existing] = await this.db
      .select()
      .from(calendarSyncMappings)
      .where(eq(calendarSyncMappings.leaveRequestId, leave.id))
      .limit(1);
    if (existing) return;

    try {
      const summary = `${this.formatLeaveType(leave.leaveType)} — ${employee.fullName}`;
      const startDate = this.formatDate(leave.startDate);
      // Google all-day events use exclusive end date
      const endDateExclusive = this.formatDatePlusOne(leave.endDate);

      // Fetch guests for this employee, ordered by position
      const guests = await this.fetchGuestsForEmployee(employee.id);

      const eventId = await this.calendar.createAllDayEvent(
        employee.email,
        summary,
        startDate,
        endDateExclusive,
        `Leave type: ${leave.leaveType}\nStatus: approved\nDays: ${requestedDays(leave.startDate, leave.endDate, leave.dayPortion as DayPortion)}`,
        guests,
        guests.length > 0 ? 'all' : 'none',
      );

      await this.db.insert(calendarSyncMappings).values({
        leaveRequestId: leave.id,
        googleEventId: eventId,
        employeeId: employee.id,
        calendarId: employee.email,
        syncDirection: 'leave_to_calendar',
      });

      this.logger.log({ leaveId: leave.id, eventId }, 'Leave synced to calendar');
    } catch (error: unknown) {
      this.logger.error({ error, leaveId: leave.id }, 'Failed to sync leave to calendar');
      // Record the error but don't block the approval
      await this.db
        .insert(calendarSyncMappings)
        .values({
          leaveRequestId: leave.id,
          googleEventId: 'FAILED',
          employeeId: employee.id,
          calendarId: employee.email,
          syncDirection: 'leave_to_calendar',
          lastSyncError: error instanceof Error ? error.message : String(error),
        })
        .onConflictDoNothing();
    }
  }

  /**
   * Called after a leave request is cancelled or rejected.
   * Deletes the corresponding Google Calendar event if one exists.
   */
  async onLeaveCancelledOrRejected(leave: LeaveRow): Promise<void> {
    if (!this.calendar.isConfigured()) return;

    const [mapping] = await this.db
      .select()
      .from(calendarSyncMappings)
      .where(eq(calendarSyncMappings.leaveRequestId, leave.id))
      .limit(1);

    if (!mapping || mapping.googleEventId === 'FAILED') return;

    try {
      await this.calendar.deleteEvent(mapping.calendarId, mapping.googleEventId);

      await this.db.delete(calendarSyncMappings).where(eq(calendarSyncMappings.id, mapping.id));

      this.logger.log(
        { leaveId: leave.id, eventId: mapping.googleEventId },
        'Calendar event deleted',
      );
    } catch (error: unknown) {
      this.logger.error({ error, leaveId: leave.id }, 'Failed to delete calendar event');
      await this.db
        .update(calendarSyncMappings)
        .set({ lastSyncError: error instanceof Error ? error.message : String(error) })
        .where(eq(calendarSyncMappings.id, mapping.id));
    }
  }

  // ── Direction 2: Calendar → Leave ────────────────────────────────────────

  /**
   * Process an incoming Google push notification.
   * Validates the channel, fetches changed events, and creates/cancels leaves.
   */
  async handleIncomingWebhook(headers: IncomingWebhookHeaders): Promise<void> {
    // Validate channel exists and token matches
    const [channel] = await this.db
      .select()
      .from(calendarPushChannels)
      .where(
        and(eq(calendarPushChannels.id, headers.channelId), eq(calendarPushChannels.active, true)),
      )
      .limit(1);

    if (!channel) {
      this.logger.warn({ channelId: headers.channelId }, 'Unknown or inactive channel');
      return;
    }

    if (channel.token !== headers.channelToken) {
      this.logger.warn(
        { channelId: headers.channelId },
        'Token mismatch — possible spoofed webhook',
      );
      return;
    }

    // 'sync' = initial confirmation, just acknowledge
    if (headers.resourceState === 'sync') {
      this.logger.debug({ channelId: headers.channelId }, 'Sync confirmation received');
      return;
    }

    // Fetch changed events using incremental sync
    try {
      const { events, nextSyncToken } = await this.calendar.listChangedEvents(
        channel.calendarId,
        channel.syncToken ?? undefined,
      );

      // Persist the new sync token
      if (nextSyncToken) {
        await this.db
          .update(calendarPushChannels)
          .set({ syncToken: nextSyncToken })
          .where(eq(calendarPushChannels.id, channel.id));
      }

      for (const event of events) {
        await this.processCalendarEvent(event, channel.calendarId, channel.employeeId);
      }
    } catch (error: unknown) {
      this.logger.error({ error, channelId: headers.channelId }, 'Failed to process webhook');
    }
  }

  /**
   * Process a single changed calendar event.
   */
  private async processCalendarEvent(
    event: calendar_v3.Schema$Event,
    calendarId: string,
    employeeId: string,
  ): Promise<void> {
    const eventId = event.id;
    if (!eventId) return;

    // Skip events created by our system
    if (event.extendedProperties?.private?.hrPortalManaged === 'true') return;

    // Check if we already have a mapping for this event
    const [existingMapping] = await this.db
      .select()
      .from(calendarSyncMappings)
      .where(
        and(
          eq(calendarSyncMappings.googleEventId, eventId),
          eq(calendarSyncMappings.calendarId, calendarId),
        ),
      )
      .limit(1);

    // If the mapping exists with leave_to_calendar direction, skip (our event)
    if (existingMapping?.syncDirection === 'leave_to_calendar') return;

    const isDeleted = event.status === 'cancelled';
    const summary = event.summary ?? '';
    const containsLeaveKeyword = summary.toLowerCase().includes(this.leaveKeyword.toLowerCase());

    if (isDeleted && existingMapping) {
      // Event deleted → cancel the leave request if still pending
      await this.cancelLeaveFromCalendar(existingMapping.leaveRequestId);
      await this.db
        .delete(calendarSyncMappings)
        .where(eq(calendarSyncMappings.id, existingMapping.id));
      return;
    }

    if (!isDeleted && containsLeaveKeyword && !existingMapping) {
      // New leave event → create leave request
      await this.createLeaveFromCalendarEvent(event, calendarId, employeeId);
    }
  }

  /**
   * Create a leave request from a Google Calendar event.
   */
  private async createLeaveFromCalendarEvent(
    event: calendar_v3.Schema$Event,
    calendarId: string,
    employeeId: string,
  ): Promise<void> {
    const eventId = event.id;
    if (!eventId) return;

    const startDate = event.start?.date ?? event.start?.dateTime?.slice(0, 10);
    const endDate = event.end?.date ?? event.end?.dateTime?.slice(0, 10);
    if (!startDate || !endDate) return;

    const start = new Date(startDate);
    // Google all-day events have exclusive end; subtract 1 day for our model
    const endDateInclusive = new Date(endDate);
    endDateInclusive.setDate(endDateInclusive.getDate() - 1);
    // Guard: if the exclusive end is same as start (edge case), use start
    const effectiveEnd = endDateInclusive < start ? start : endDateInclusive;

    const leaveType = this.parseLeaveTypeFromSummary(event.summary ?? '');
    // Calendar-originated events are always full-day; no half-day detection.
    const dayPortion: DayPortion = 'full';
    const days = requestedDays(start, effectiveEnd, dayPortion);

    try {
      const [leaveRow] = await this.db
        .insert(leaveRequests)
        .values({
          employeeId,
          leaveType,
          startDate: start,
          endDate: effectiveEnd,
          dayPortion,
          status: 'pending',
          sourceType: 'google_calendar',
        })
        .returning();

      if (!leaveRow) return;

      // Start approval workflow — keep derived halfDay boolean for template compat (AC3.2)
      await this.workflow.startInstance({
        requestType: 'leave',
        subjectId: leaveRow.id,
        submittedByEmployeeId: employeeId,
        context: { leaveType, days, halfDay: false, dayPortion },
      });

      // Audit trail — use a synthetic system actor
      await this.audit.record({
        actorId: employeeId,
        actorRole: 'employee',
        employeeId,
        leaveRequestId: leaveRow.id,
        action: 'created',
        fromStatus: null,
        toStatus: 'pending',
        leaveType,
        days,
        comment: `Auto-created from Google Calendar event: ${event.summary}`,
      });

      // Create the sync mapping
      await this.db.insert(calendarSyncMappings).values({
        leaveRequestId: leaveRow.id,
        googleEventId: eventId,
        employeeId,
        calendarId,
        syncDirection: 'calendar_to_leave',
      });

      this.logger.log(
        { eventId, leaveId: leaveRow.id, leaveType },
        'Leave request created from calendar event',
      );
    } catch (error: unknown) {
      this.logger.error(
        { error, eventId, calendarId },
        'Failed to create leave from calendar event',
      );
    }
  }

  /**
   * Cancel a leave request that was created from a calendar event.
   */
  private async cancelLeaveFromCalendar(leaveRequestId: string | null): Promise<void> {
    if (!leaveRequestId) return;

    const [leave] = await this.db
      .select()
      .from(leaveRequests)
      .where(eq(leaveRequests.id, leaveRequestId))
      .limit(1);

    if (!leave || leave.status !== 'pending') return;

    await this.db
      .update(leaveRequests)
      .set({ status: 'rejected' })
      .where(eq(leaveRequests.id, leaveRequestId));

    this.logger.log({ leaveRequestId }, 'Cancelled pending leave — calendar event deleted');
  }

  // ── Channel management ───────────────────────────────────────────────────

  /**
   * Create push notification channels for all active employees.
   */
  async setupWatchForAllEmployees(): Promise<{
    created: number;
    errors: number;
    results: EmployeeSyncResult[];
  }> {
    if (!this.calendar.isConfigured()) return { created: 0, errors: 0, results: [] };

    const webhookBaseUrl = this.config.get<string>('GOOGLE_CALENDAR_WEBHOOK_BASE_URL');
    if (!webhookBaseUrl) {
      this.logger.warn('GOOGLE_CALENDAR_WEBHOOK_BASE_URL not set — skipping watch setup');
      return { created: 0, errors: 0, results: [] };
    }

    const activeEmployees = await this.db
      .select({ id: employees.id, email: employees.email })
      .from(employees)
      .where(eq(employees.active, true));

    let created = 0;
    let errors = 0;
    const results: EmployeeSyncResult[] = [];

    for (const employee of activeEmployees) {
      const result = await this.attemptWatch(employee.id, employee.email, webhookBaseUrl);
      results.push(result);
      if (result.status === 'active') created++;
      else errors++;
    }

    this.logger.log({ created, errors, total: activeEmployees.length }, 'Watch setup complete');
    return { created, errors, results };
  }

  /**
   * Retry watch setup for a single employee (admin-triggered).
   */
  async setupWatchForEmployeeById(employeeId: string): Promise<EmployeeSyncResult> {
    const [employee] = await this.db
      .select({ id: employees.id, email: employees.email })
      .from(employees)
      .where(eq(employees.id, employeeId))
      .limit(1);

    if (!employee) {
      return {
        employeeId,
        email: '',
        status: 'failed',
        channelId: null,
        error: 'Employee not found',
      };
    }

    if (!this.calendar.isConfigured()) {
      await this.upsertEmployeeStatus(employee.id, employee.email, {
        status: 'not_configured',
        lastError: 'Google Calendar service account not configured',
      });
      return {
        employeeId: employee.id,
        email: employee.email,
        status: 'not_configured',
        channelId: null,
        error: 'Google Calendar service account not configured',
      };
    }

    const webhookBaseUrl = this.config.get<string>('GOOGLE_CALENDAR_WEBHOOK_BASE_URL');
    if (!webhookBaseUrl) {
      await this.upsertEmployeeStatus(employee.id, employee.email, {
        status: 'not_configured',
        lastError: 'GOOGLE_CALENDAR_WEBHOOK_BASE_URL not set',
      });
      return {
        employeeId: employee.id,
        email: employee.email,
        status: 'not_configured',
        channelId: null,
        error: 'GOOGLE_CALENDAR_WEBHOOK_BASE_URL not set',
      };
    }

    return this.attemptWatch(employee.id, employee.email, webhookBaseUrl);
  }

  /**
   * Attempt to create a watch channel for one employee and persist the outcome.
   */
  private async attemptWatch(
    employeeId: string,
    email: string,
    webhookBaseUrl: string,
  ): Promise<EmployeeSyncResult> {
    await this.upsertEmployeeStatus(employeeId, email, {
      status: 'pending',
      lastAttemptAt: new Date(),
    });

    try {
      const { channelId, expiration } = await this.setupWatchForEmployee(
        employeeId,
        email,
        webhookBaseUrl,
      );
      await this.upsertEmployeeStatus(employeeId, email, {
        status: 'active',
        lastSuccessAt: new Date(),
        lastError: null,
        activeChannelId: channelId,
        channelExpiration: expiration,
      });
      return { employeeId, email, status: 'active', channelId, error: null };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error({ email, message }, 'Failed to setup watch');
      await this.upsertEmployeeStatus(employeeId, email, {
        status: 'failed',
        lastFailureAt: new Date(),
        lastError: message,
        activeChannelId: null,
      });
      return { employeeId, email, status: 'failed', channelId: null, error: message };
    }
  }

  private async upsertEmployeeStatus(
    employeeId: string,
    calendarId: string,
    patch: {
      status: EmployeeSyncStatus;
      lastAttemptAt?: Date;
      lastSuccessAt?: Date;
      lastFailureAt?: Date;
      lastError?: string | null;
      activeChannelId?: string | null;
      channelExpiration?: Date | null;
    },
  ): Promise<void> {
    const setValues: Record<string, unknown> = {
      calendarId,
      status: patch.status,
      updatedAt: new Date(),
    };
    if (patch.lastAttemptAt !== undefined) setValues.lastAttemptAt = patch.lastAttemptAt;
    if (patch.lastSuccessAt !== undefined) setValues.lastSuccessAt = patch.lastSuccessAt;
    if (patch.lastFailureAt !== undefined) setValues.lastFailureAt = patch.lastFailureAt;
    if (patch.lastError !== undefined) setValues.lastError = patch.lastError;
    if (patch.activeChannelId !== undefined) setValues.activeChannelId = patch.activeChannelId;
    if (patch.channelExpiration !== undefined)
      setValues.channelExpiration = patch.channelExpiration;

    await this.db
      .insert(calendarSyncEmployeeStatus)
      .values({
        employeeId,
        calendarId,
        status: patch.status,
        lastAttemptAt: patch.lastAttemptAt ?? null,
        lastSuccessAt: patch.lastSuccessAt ?? null,
        lastFailureAt: patch.lastFailureAt ?? null,
        lastError: patch.lastError ?? null,
        activeChannelId: patch.activeChannelId ?? null,
        channelExpiration: patch.channelExpiration ?? null,
      })
      .onConflictDoUpdate({
        target: calendarSyncEmployeeStatus.employeeId,
        set: setValues,
      });
  }

  /**
   * Fetch calendar guests for an employee, ordered by position.
   * Returns array of { email } objects for Google Calendar attendees.
   */
  private async fetchGuestsForEmployee(employeeId: string): Promise<Array<{ email: string }>> {
    const guests = await this.db
      .select({
        email: employees.email,
      })
      .from(calendarSyncGuests)
      .innerJoin(employees, eq(employees.id, calendarSyncGuests.guestEmployeeId))
      .where(eq(calendarSyncGuests.employeeId, employeeId))
      .orderBy(asc(calendarSyncGuests.position));

    return guests
      .filter((g) => g.email) // Only include guests with valid email
      .map((g) => ({ email: g.email }));
  }

  /**
   * Create a push notification channel for a single employee.
   */
  private async setupWatchForEmployee(
    employeeId: string,
    email: string,
    webhookBaseUrl: string,
  ): Promise<{ channelId: string; expiration: Date }> {
    // Deactivate any existing channel for this calendar
    await this.db
      .update(calendarPushChannels)
      .set({ active: false })
      .where(
        and(eq(calendarPushChannels.calendarId, email), eq(calendarPushChannels.active, true)),
      );

    const channelId = randomUUID();
    const token = randomUUID(); // secret for webhook validation
    const webhookUrl = `${webhookBaseUrl}/api/google-calendar/webhook`;

    const response = await this.calendar.watchCalendar(email, channelId, token, webhookUrl);

    // Do an initial event list to get the first sync token
    const { nextSyncToken } = await this.calendar.listChangedEvents(email);

    await this.db.insert(calendarPushChannels).values({
      id: channelId,
      employeeId,
      calendarId: email,
      resourceId: response.resourceId,
      token,
      expiration: response.expiration,
      syncToken: nextSyncToken || null,
      active: true,
    });

    return { channelId, expiration: response.expiration };
  }

  /**
   * Renew channels that expire within the next 6 hours.
   */
  async renewExpiringChannels(): Promise<{ renewed: number; errors: number }> {
    if (!this.calendar.isConfigured()) return { renewed: 0, errors: 0 };

    const webhookBaseUrl = this.config.get<string>('GOOGLE_CALENDAR_WEBHOOK_BASE_URL');
    if (!webhookBaseUrl) return { renewed: 0, errors: 0 };

    const sixHoursFromNow = new Date(Date.now() + 6 * 60 * 60 * 1000);

    const expiring = await this.db
      .select()
      .from(calendarPushChannels)
      .where(
        and(
          eq(calendarPushChannels.active, true),
          lte(calendarPushChannels.expiration, sixHoursFromNow),
        ),
      );

    let renewed = 0;
    let errors = 0;

    for (const channel of expiring) {
      try {
        // Stop the old channel
        await this.calendar.stopChannel(channel.id, channel.resourceId, channel.calendarId);

        // Mark old as inactive
        await this.db
          .update(calendarPushChannels)
          .set({ active: false })
          .where(eq(calendarPushChannels.id, channel.id));

        // Create new channel
        await this.setupWatchForEmployee(channel.employeeId, channel.calendarId, webhookBaseUrl);
        renewed++;
      } catch (error: unknown) {
        this.logger.error({ error, channelId: channel.id }, 'Failed to renew channel');
        errors++;
      }
    }

    if (renewed > 0 || errors > 0) {
      this.logger.log({ renewed, errors }, 'Channel renewal complete');
    }
    return { renewed, errors };
  }

  /**
   * Stop all active channels and deactivate them.
   */
  async stopAllChannels(): Promise<number> {
    const channels = await this.db
      .select()
      .from(calendarPushChannels)
      .where(eq(calendarPushChannels.active, true));

    for (const channel of channels) {
      try {
        await this.calendar.stopChannel(channel.id, channel.resourceId, channel.calendarId);
      } catch {
        // Best-effort cleanup
      }
      await this.db
        .update(calendarPushChannels)
        .set({ active: false })
        .where(eq(calendarPushChannels.id, channel.id));

      // Mark employee as disabled
      await this.upsertEmployeeStatus(channel.employeeId, channel.calendarId, {
        status: 'disabled',
        activeChannelId: null,
        channelExpiration: null,
      });
    }

    return channels.length;
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  /**
   * Try to parse a leave type from the event summary.
   * e.g. "Sick Leave" → 'sick', "Annual Leave" → 'annual'. Default: 'annual'.
   */
  private parseLeaveTypeFromSummary(summary: string): string {
    const lower = summary.toLowerCase();
    if (lower.includes('sick')) return 'sick';
    if (lower.includes('maternity')) return 'maternity';
    if (lower.includes('paternity')) return 'paternity';
    if (lower.includes('marriage')) return 'marriage';
    if (lower.includes('bereave')) return 'bereave';
    if (lower.includes('hajj')) return 'hajj';
    return 'annual';
  }

  private formatLeaveType(leaveType: string): string {
    return (
      leaveType
        .split('_')
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(' ') + ' Leave'
    );
  }

  private formatDate(date: Date): string {
    return date.toISOString().slice(0, 10);
  }

  private formatDatePlusOne(date: Date): string {
    const next = new Date(date);
    next.setDate(next.getDate() + 1);
    return next.toISOString().slice(0, 10);
  }
}
