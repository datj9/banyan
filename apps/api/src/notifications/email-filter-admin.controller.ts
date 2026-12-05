/**
 * Admin email recipient filter controller (HR-44 WS4).
 *
 * GET    /admin/email-filter         — list all entries grouped by list type
 * POST   /admin/email-filter         — add a new filter entry
 * DELETE /admin/email-filter/:id     — remove a filter entry
 *
 * Guards: JwtAuthGuard + RolesGuard (@Roles hr, system_admin) + RoutePermissionGuard.
 * Route key: 'admin.emailFilter' (seeded by PermissionsService.bootstrap()).
 */
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { IsIn, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';
import { EmailRecipientFilterService } from '@/notifications/email-filter.service';
import type { AppRole } from '@/hr/roles.decorator';

interface AuthedRequest extends Request {
  user: { id: string; email: string; role: AppRole };
}

/**
 * Accepts:
 *   - full address: alice@x.com
 *   - @domain:      @x.com
 *   - bare domain:  x.com  /  sub.x.co.uk
 */
const PATTERN_REGEX =
  /^(@?([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}|[a-z0-9._%+-]+@([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,})$/i;

class AddFilterEntryBody {
  @ApiProperty({ description: 'Email address (alice@x.com) or domain (x.com / @x.com)' })
  @IsNotEmpty()
  @IsString()
  @MaxLength(254)
  @Matches(PATTERN_REGEX, {
    message:
      'pattern must be a valid email address (alice@x.com), @domain (@x.com), or bare domain (x.com)',
  })
  pattern!: string;

  @ApiProperty({ enum: ['whitelist', 'blacklist'] })
  @IsIn(['whitelist', 'blacklist'])
  listType!: 'whitelist' | 'blacklist';

  @ApiPropertyOptional({ description: 'Optional human-readable note' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

@ApiTags('admin-email-filter')
@ApiBearerAuth()
@Controller('admin/email-filter')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
@Roles('hr', 'system_admin')
@RequiresRoute('admin.emailFilter')
export class EmailFilterAdminController {
  constructor(private readonly filter: EmailRecipientFilterService) {}

  @Get()
  async list() {
    return this.filter.list();
  }

  @Post()
  @HttpCode(201)
  async add(@Req() req: AuthedRequest, @Body() body: AddFilterEntryBody) {
    return this.filter.addEntry(body.pattern, body.listType, req.user.id, body.note);
  }

  @Delete(':id')
  @HttpCode(200)
  async remove(@Req() req: AuthedRequest, @Param('id') id: string) {
    await this.filter.removeEntry(id, req.user.id);
    return { id };
  }
}
