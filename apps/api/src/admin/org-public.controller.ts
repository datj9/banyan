import { Controller, Get, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { OrgSettingsService } from '@/admin/org-settings.service';

/**
 * Public (unauthenticated) org-settings endpoints.
 *
 * The login page needs company name and logo before the user has a JWT,
 * so these routes must NOT have any auth guards.
 */
@ApiTags('org-public')
@Controller('org')
export class OrgPublicController {
  constructor(private readonly orgSettings: OrgSettingsService) {}

  /** Public settings payload (company name + logo URL). */
  @Get('settings')
  async settings() {
    return this.orgSettings.getPublicSettings();
  }

  /** Stream the organisation logo image from S3. */
  @Get('logo')
  async logo(@Res() res: Response) {
    const result = await this.orgSettings.getLogoStream();
    if (!result) {
      res.status(404).json({ message: 'no logo configured' });
      return;
    }
    res.set('Content-Type', result.contentType);
    res.set('Cache-Control', 'public, max-age=3600');
    const nodeStream = result.stream as NodeJS.ReadableStream;
    nodeStream.pipe(res);
  }
}
