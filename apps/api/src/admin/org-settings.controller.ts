import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Patch,
  Post,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request } from 'express';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { OrgSettingsService } from '@/admin/org-settings.service';

interface AuthedRequest extends Request {
  user: { id: string; email: string; role: string };
}

type AiBudgetType = 'per_user' | 'org_pool';

class UpdateOrgSettingsBody {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  companyName?: string;

  @IsOptional()
  @IsBoolean()
  allowGoogleLogin?: boolean;

  @IsOptional()
  @IsIn(['per_user', 'org_pool'])
  aiBudgetType?: AiBudgetType;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000)
  aiBudgetUsdCentsPerUserMonth?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000)
  aiBudgetUsdCentsOrgMonth?: number;
}

@ApiTags('admin-org-settings')
@ApiBearerAuth()
@Controller('admin/org-settings')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('system_admin')
export class OrgSettingsController {
  constructor(private readonly orgSettings: OrgSettingsService) {}

  @Get()
  async get() {
    const settings = await this.orgSettings.getSettings();
    const v = settings.updatedAt ? settings.updatedAt.getTime() : Date.now();
    return {
      companyName: settings.companyName,
      logoUrl: settings.logoKey ? `/api/org/logo?v=${v}` : null,
      allowGoogleLogin: settings.allowGoogleLogin ?? false,
      aiBudgetType: settings.aiBudgetType ?? 'per_user',
      aiBudgetUsdCentsPerUserMonth: settings.aiBudgetUsdCentsPerUserMonth ?? 50,
      aiBudgetUsdCentsOrgMonth: settings.aiBudgetUsdCentsOrgMonth ?? 5000,
    };
  }

  @Patch()
  @HttpCode(200)
  async update(@Req() req: AuthedRequest, @Body() body: UpdateOrgSettingsBody) {
    if (
      body.companyName === undefined &&
      body.allowGoogleLogin === undefined &&
      body.aiBudgetType === undefined &&
      body.aiBudgetUsdCentsPerUserMonth === undefined &&
      body.aiBudgetUsdCentsOrgMonth === undefined
    ) {
      throw new BadRequestException('At least one field is required');
    }
    let current = await this.orgSettings.getSettings();
    if (body.companyName !== undefined) {
      const updated = await this.orgSettings.updateCompanyName(body.companyName, req.user.id);
      if (!updated) throw new BadRequestException('Failed to save company name');
      current = updated;
    }
    if (body.allowGoogleLogin !== undefined) {
      const updated = await this.orgSettings.updateAllowGoogleLogin(
        body.allowGoogleLogin,
        req.user.id,
      );
      if (!updated) throw new BadRequestException('Failed to save Google login setting');
      current = updated;
    }
    if (
      body.aiBudgetType !== undefined ||
      body.aiBudgetUsdCentsPerUserMonth !== undefined ||
      body.aiBudgetUsdCentsOrgMonth !== undefined
    ) {
      const updated = await this.orgSettings.updateAiBudget(
        {
          aiBudgetType: body.aiBudgetType,
          aiBudgetUsdCentsPerUserMonth: body.aiBudgetUsdCentsPerUserMonth,
          aiBudgetUsdCentsOrgMonth: body.aiBudgetUsdCentsOrgMonth,
        },
        req.user.id,
      );
      if (!updated) throw new BadRequestException('Failed to save AI budget setting');
      current = updated;
    }
    const v = current.updatedAt ? current.updatedAt.getTime() : Date.now();
    return {
      companyName: current.companyName,
      logoUrl: current.logoKey ? `/api/org/logo?v=${v}` : null,
      allowGoogleLogin: current.allowGoogleLogin ?? false,
      aiBudgetType: current.aiBudgetType ?? 'per_user',
      aiBudgetUsdCentsPerUserMonth: current.aiBudgetUsdCentsPerUserMonth ?? 50,
      aiBudgetUsdCentsOrgMonth: current.aiBudgetUsdCentsOrgMonth ?? 5000,
    };
  }

  @Post('logo')
  @UseInterceptors(FileInterceptor('logo', { limits: { fileSize: 2 * 1024 * 1024 } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { logo: { type: 'string', format: 'binary' } },
    },
  })
  @HttpCode(200)
  async uploadLogo(@Req() req: AuthedRequest, @UploadedFile() file: Express.Multer.File) {
    if (!file) {
      throw new BadRequestException('logo file required');
    }
    return this.orgSettings.uploadLogo(file.buffer, file.mimetype, file.originalname, req.user.id);
  }

  @Delete('logo')
  @HttpCode(200)
  async deleteLogo(@Req() req: AuthedRequest) {
    return this.orgSettings.deleteLogo(req.user.id);
  }
}
