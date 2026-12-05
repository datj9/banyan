import {
  Controller,
  Get,
  Post,
  Put,
  UseGuards,
  Inject,
  HttpCode,
  Param,
  Body,
  BadRequestException,
  NotFoundException,
  Query,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsUUID } from 'class-validator';
import { eq, and, gte, inArray, asc, ilike, or } from 'drizzle-orm';
import { ConfigService } from '@nestjs/config';
import { DB, type Db } from '@/db/db.module';
import {
  calendarPushChannels,
  calendarSyncEmployeeStatus,
  calendarSyncMappings,
  calendarSyncGuests,
  employees,
} from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { RequiresRoute } from '@/permissions/requires-route.decorator';
import { GoogleCalendarSyncService } from '@/google-calendar/google-calendar-sync.service';
import { GoogleCalendarService } from '@/google-calendar/google-calendar.service';

const SYNC_STATUSES = ['not_configured', 'pending', 'active', 'failed', 'disabled'] as const;
type SyncStatus = (typeof SYNC_STATUSES)[number];

class CalendarSyncGuestsDto {
  @IsArray()
  @ArrayMaxSize(3)
  @IsUUID('4', { each: true })
  guestEmployeeIds!: string[];
}

@ApiTags('admin/calendar-sync')
@ApiBearerAuth()
@Controller('admin/calendar-sync')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('system_admin')
@RequiresRoute('admin.calendarSync')
export class CalendarSyncController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly syncService: GoogleCalendarSyncService,
    private readonly calendarService: GoogleCalendarService,
    private readonly config: ConfigService,
  ) {}

  /**
   * Get sync status: whether configured, active channel count, recent errors.
   */
  @Get('status')
  async status() {
    const configured = this.calendarService.isConfigured();

    const activeChannels = await this.db
      .select()
      .from(calendarPushChannels)
      .where(eq(calendarPushChannels.active, true));

    const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const recentErrors = await this.db
      .select()
      .from(calendarSyncMappings)
      .where(
        and(
          gte(calendarSyncMappings.syncedAt, oneDayAgo),
          eq(calendarSyncMappings.googleEventId, 'FAILED'),
        ),
      );

    return {
      configured,
      activeChannelCount: activeChannels.length,
      channelsExpiringSoon: activeChannels.filter(
        (channel) => channel.expiration <= new Date(Date.now() + 6 * 60 * 60 * 1000),
      ).length,
      recentErrorCount: recentErrors.length,
    };
  }

  /**
   * List employees with their Google Calendar watch status and guests.
   */
  @Get('users')
  async users() {
    return this.usersWithGuests();
  }

  /**
   * Enable sync: create push notification channels for all active employees.
   */
  @Post('enable')
  @HttpCode(200)
  async enable() {
    const result = await this.syncService.setupWatchForAllEmployees();
    return {
      message: 'Calendar sync enabled',
      channelsCreated: result.created,
      errors: result.errors,
      results: result.results,
    };
  }

  /**
   * Retry sync for one employee.
   */
  @Post('users/:employeeId/retry')
  @HttpCode(200)
  async retry(@Param('employeeId') employeeId: string) {
    return this.syncService.setupWatchForEmployeeById(employeeId);
  }

  /**
   * Disable sync: stop all active push channels.
   */
  @Post('disable')
  @HttpCode(200)
  async disable() {
    const stopped = await this.syncService.stopAllChannels();
    return {
      message: 'Calendar sync disabled',
      channelsStopped: stopped,
    };
  }

  /**
   * Force-refresh all push channels (stop existing + create new).
   */
  @Post('refresh-channels')
  @HttpCode(200)
  async refreshChannels() {
    await this.syncService.stopAllChannels();
    const result = await this.syncService.setupWatchForAllEmployees();
    return {
      message: 'All channels refreshed',
      channelsCreated: result.created,
      errors: result.errors,
      results: result.results,
    };
  }

  /**
   * Set guests for an employee (max 3).
   * PUT body: { guestEmployeeIds: string[] }
   */
  @Put('users/:employeeId/guests')
  async setGuests(@Param('employeeId') employeeId: string, @Body() body: CalendarSyncGuestsDto) {
    const { guestEmployeeIds } = body;

    // Validate max 3 guests
    if (guestEmployeeIds.length > 3) {
      throw new BadRequestException('Maximum 3 guests allowed');
    }

    // Validate no duplicates
    const uniqueIds = new Set(guestEmployeeIds);
    if (uniqueIds.size !== guestEmployeeIds.length) {
      throw new BadRequestException('Duplicate guest IDs are not allowed');
    }

    // Validate host cannot be their own guest
    if (guestEmployeeIds.includes(employeeId)) {
      throw new BadRequestException('Employee cannot be their own guest');
    }

    // Validate host exists
    const [host] = await this.db
      .select()
      .from(employees)
      .where(eq(employees.id, employeeId))
      .limit(1);
    if (!host) {
      throw new NotFoundException('Host employee not found');
    }

    // Validate all guest employees exist and have email
    if (guestEmployeeIds.length > 0) {
      const guestRows = await this.db
        .select({ id: employees.id, email: employees.email, active: employees.active })
        .from(employees)
        .where(inArray(employees.id, guestEmployeeIds));

      if (guestRows.length !== guestEmployeeIds.length) {
        throw new BadRequestException('One or more guest employees not found');
      }

      // Check for inactive or missing email
      for (const guest of guestRows) {
        if (!guest.active) {
          throw new BadRequestException('Guest employee must be active');
        }
        if (!guest.email) {
          throw new BadRequestException('Guest employee must have an email');
        }
      }
    }

    // Atomic replace: delete existing, insert new
    await this.db.delete(calendarSyncGuests).where(eq(calendarSyncGuests.employeeId, employeeId));

    if (guestEmployeeIds.length > 0) {
      const inserts = guestEmployeeIds.map((guestId, idx) => ({
        employeeId,
        guestEmployeeId: guestId,
        position: idx,
      }));
      await this.db.insert(calendarSyncGuests).values(inserts);
    }

    // Fetch and return the updated guest list with details
    const guestDetails = await this.db
      .select({
        employeeId: calendarSyncGuests.guestEmployeeId,
        fullName: employees.fullName,
        email: employees.email,
      })
      .from(calendarSyncGuests)
      .innerJoin(employees, eq(employees.id, calendarSyncGuests.guestEmployeeId))
      .where(eq(calendarSyncGuests.employeeId, employeeId))
      .orderBy(asc(calendarSyncGuests.position));

    return {
      employeeId,
      guests: guestDetails.map((g) => ({
        employeeId: g.employeeId,
        fullName: g.fullName,
        email: g.email,
      })),
    };
  }

  /**
   * Search for guest candidates (employees that can be added as guests).
   * Query param: q (searches fullName and email)
   */
  @Get('guest-candidates')
  async guestCandidates(@Query('q') q?: string) {
    const baseActive = eq(employees.active, true);
    const whereCondition =
      q && q.trim()
        ? and(
            baseActive,
            or(ilike(employees.fullName, `%${q.trim()}%`), ilike(employees.email, `%${q.trim()}%`)),
          )
        : baseActive;

    const candidates = await this.db
      .select({
        employeeId: employees.id,
        fullName: employees.fullName,
        email: employees.email,
      })
      .from(employees)
      .where(whereCondition);

    return { candidates };
  }

  /**
   * Get all employees with their guests for the calendar sync admin UI.
   */
  async usersWithGuests() {
    const configured = this.calendarService.isConfigured();
    const webhookBaseUrlSet = Boolean(this.config.get<string>('GOOGLE_CALENDAR_WEBHOOK_BASE_URL'));

    const rows = await this.db
      .select({
        employeeId: employees.id,
        employeeCode: employees.employeeCode,
        fullName: employees.fullName,
        email: employees.email,
        active: employees.active,
        status: calendarSyncEmployeeStatus.status,
        lastAttemptAt: calendarSyncEmployeeStatus.lastAttemptAt,
        lastSuccessAt: calendarSyncEmployeeStatus.lastSuccessAt,
        lastFailureAt: calendarSyncEmployeeStatus.lastFailureAt,
        lastError: calendarSyncEmployeeStatus.lastError,
        channelId: calendarSyncEmployeeStatus.activeChannelId,
        channelExpiration: calendarSyncEmployeeStatus.channelExpiration,
      })
      .from(employees)
      .leftJoin(
        calendarSyncEmployeeStatus,
        eq(calendarSyncEmployeeStatus.employeeId, employees.id),
      );

    // Fetch all guests in one query
    const allGuests = await this.db
      .select({
        employeeId: calendarSyncGuests.employeeId,
        guestEmployeeId: calendarSyncGuests.guestEmployeeId,
        guestFullName: employees.fullName,
        guestEmail: employees.email,
        position: calendarSyncGuests.position,
      })
      .from(calendarSyncGuests)
      .innerJoin(employees, eq(employees.id, calendarSyncGuests.guestEmployeeId))
      .orderBy(asc(calendarSyncGuests.position));

    // Group guests by employee
    const guestsByEmployee = new Map<
      string,
      Array<{ employeeId: string; fullName: string; email: string }>
    >();
    for (const g of allGuests) {
      const list = guestsByEmployee.get(g.employeeId) || [];
      list.push({
        employeeId: g.guestEmployeeId,
        fullName: g.guestFullName,
        email: g.guestEmail,
      });
      guestsByEmployee.set(g.employeeId, list);
    }

    const users = rows.map((row) => {
      const status = this.normalizeStatus(row.status, configured, webhookBaseUrlSet, row.email);
      const guests = guestsByEmployee.get(row.employeeId) || [];
      return {
        employeeId: row.employeeId,
        employeeCode: row.employeeCode,
        fullName: row.fullName,
        email: row.email,
        active: row.active,
        status,
        lastAttemptAt: row.lastAttemptAt,
        lastSuccessAt: row.lastSuccessAt,
        lastFailureAt: row.lastFailureAt,
        lastError: row.lastError,
        channelId: row.channelId,
        channelExpiration: row.channelExpiration,
        guests,
      };
    });

    const totals = {
      total: users.length,
      active: users.filter((user) => user.status === 'active').length,
      failed: users.filter((user) => user.status === 'failed').length,
      notConfigured: users.filter((user) => user.status === 'not_configured').length,
      pending: users.filter((user) => user.status === 'pending').length,
      disabled: users.filter((user) => user.status === 'disabled').length,
    };

    return { configured, webhookBaseUrlSet, totals, users };
  }

  private normalizeStatus(
    stored: string | null,
    configured: boolean,
    webhookBaseUrlSet: boolean,
    email: string | null,
  ): SyncStatus {
    if (!configured || !webhookBaseUrlSet || !email) return 'not_configured';
    if (SYNC_STATUSES.includes(stored as SyncStatus)) return stored as SyncStatus;
    return 'not_configured';
  }
}
