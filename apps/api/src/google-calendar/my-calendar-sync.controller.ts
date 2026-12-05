import { Controller, Get, Inject, Req, UseGuards } from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import { eq } from 'drizzle-orm';
import type { Request } from 'express';
import { DB, type Db } from '@/db/db.module';
import { calendarSyncEmployeeStatus, employees } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { GoogleCalendarService } from '@/google-calendar/google-calendar.service';

interface AuthedRequest extends Request {
  user: { id: string; email: string; role: string };
}

@ApiTags('me/calendar-sync')
@ApiBearerAuth()
@Controller('me/calendar-sync')
@UseGuards(JwtAuthGuard)
export class MyCalendarSyncController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly calendarService: GoogleCalendarService,
    private readonly config: ConfigService,
  ) {}

  @Get('status')
  async myStatus(@Req() req: AuthedRequest) {
    const configured = this.calendarService.isConfigured();
    const webhookBaseUrlSet = Boolean(this.config.get<string>('GOOGLE_CALENDAR_WEBHOOK_BASE_URL'));

    const [employee] = await this.db
      .select({ id: employees.id, email: employees.email })
      .from(employees)
      .where(eq(employees.email, req.user.email))
      .limit(1);

    if (!employee) {
      return {
        employeeId: null,
        email: req.user.email ?? null,
        configured,
        webhookBaseUrlSet,
        status: 'not_configured' as const,
        lastAttemptAt: null,
        lastSuccessAt: null,
        lastFailureAt: null,
        lastError: null,
        channelExpiration: null,
      };
    }

    const [row] = await this.db
      .select()
      .from(calendarSyncEmployeeStatus)
      .where(eq(calendarSyncEmployeeStatus.employeeId, employee.id))
      .limit(1);

    if (!row) {
      return {
        employeeId: employee.id,
        email: employee.email,
        configured,
        webhookBaseUrlSet,
        status: 'not_configured' as const,
        lastAttemptAt: null,
        lastSuccessAt: null,
        lastFailureAt: null,
        lastError: null,
        channelExpiration: null,
      };
    }

    const status =
      !configured || !webhookBaseUrlSet
        ? 'not_configured'
        : (row.status as 'not_configured' | 'pending' | 'active' | 'failed' | 'disabled');

    return {
      employeeId: employee.id,
      email: employee.email,
      configured,
      webhookBaseUrlSet,
      status,
      lastAttemptAt: row.lastAttemptAt,
      lastSuccessAt: row.lastSuccessAt,
      lastFailureAt: row.lastFailureAt,
      lastError: row.lastError,
      channelExpiration: row.channelExpiration,
    };
  }
}
