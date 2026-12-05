/**
 * Admin notification center controller (HR-43 WS6).
 *
 * GET  /admin/notifications         — catalog merged with enabled state
 * PATCH /admin/notifications/:key   — toggle one key (body: { enabled: boolean })
 * POST /admin/notifications/disable-all
 * POST /admin/notifications/enable-all
 *
 * Guards: JwtAuthGuard + RolesGuard (@Roles hr, system_admin) + RoutePermissionGuard.
 * Route key: 'admin.notifications' (seeded by PermissionsService.bootstrap()).
 */
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { IsBoolean } from 'class-validator';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';
import { NotificationGateService } from '@/notifications/notification-gate.service';
import type { AppRole } from '@/hr/roles.decorator';

interface AuthedRequest extends Request {
  user: { id: string; email: string; role: AppRole };
}

class ToggleNotificationBody {
  @ApiProperty({ description: 'true = enabled, false = disabled' })
  @IsBoolean()
  enabled!: boolean;
}

@ApiTags('admin-notifications')
@ApiBearerAuth()
@Controller('admin/notifications')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
@Roles('hr', 'system_admin')
@RequiresRoute('admin.notifications')
export class NotificationsAdminController {
  constructor(private readonly gate: NotificationGateService) {}

  @Get()
  async list() {
    return this.gate.getCatalogWithState();
  }

  @Patch(':key')
  @HttpCode(200)
  async toggle(
    @Req() req: AuthedRequest,
    @Param('key') key: string,
    @Body() body: ToggleNotificationBody,
  ) {
    if (typeof body.enabled !== 'boolean') {
      throw new BadRequestException('enabled must be a boolean');
    }
    await this.gate.setEnabled(key, body.enabled, req.user.id);
    return { key, enabled: body.enabled };
  }

  @Post('disable-all')
  @HttpCode(200)
  async disableAll(@Req() req: AuthedRequest) {
    await this.gate.setAll(false, req.user.id);
    return { enabled: false };
  }

  @Post('enable-all')
  @HttpCode(200)
  async enableAll(@Req() req: AuthedRequest) {
    await this.gate.setAll(true, req.user.id);
    return { enabled: true };
  }
}
