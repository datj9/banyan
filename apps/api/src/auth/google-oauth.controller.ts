import {
  Controller,
  Get,
  Query,
  Res,
  Req,
  Inject,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import { GoogleOAuthService } from '@/auth/google-oauth.service';
import { AuthService } from '@/auth/auth.service';
import { DB, type Db } from '@/db/db.module';
import { users, employees, organizationSettings } from '@/db/schema';

const REFRESH_COOKIE = 'hr_rt';

@ApiTags('auth')
@Controller('auth/google')
export class GoogleOAuthController {
  private readonly logger = new Logger(GoogleOAuthController.name);

  constructor(
    private readonly googleOAuth: GoogleOAuthService,
    private readonly authService: AuthService,
    @Inject(DB) private readonly db: Db,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Redirect to Google consent screen.' })
  async redirect(@Res() res: Response) {
    const [settings] = await this.db.select().from(organizationSettings).limit(1);
    if (!settings?.allowGoogleLogin) {
      throw new UnauthorizedException('Google login is not enabled');
    }
    if (!this.googleOAuth.isConfigured) {
      throw new UnauthorizedException('Google OAuth is not configured');
    }
    const url = this.googleOAuth.getAuthUrl();
    res.redirect(url);
  }

  @Get('callback')
  @ApiOperation({ summary: 'Google OAuth callback — exchanges code for tokens.' })
  async callback(
    @Query('code') code: string,
    @Query('error') error: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const frontendUrl = process.env.WEB_URL ?? 'http://localhost:5173';

    if (error || !code) {
      return res.redirect(`${frontendUrl}/login?error=google_auth_cancelled`);
    }

    try {
      const googleUser = await this.googleOAuth.exchangeCode(code);

      let [userRow] = await this.db
        .select()
        .from(users)
        .where(eq(users.googleId, googleUser.googleId))
        .limit(1);

      if (!userRow) {
        [userRow] = await this.db
          .select()
          .from(users)
          .where(eq(users.email, googleUser.email))
          .limit(1);

        if (!userRow) {
          return res.redirect(`${frontendUrl}/login?error=no_account`);
        }

        await this.db
          .update(users)
          .set({ googleId: googleUser.googleId, updatedAt: new Date() })
          .where(eq(users.id, userRow.id));
      }

      if (userRow.employeeId) {
        const [emp] = await this.db
          .select({ active: employees.active })
          .from(employees)
          .where(eq(employees.id, userRow.employeeId))
          .limit(1);
        if (emp && !emp.active) {
          return res.redirect(`${frontendUrl}/login?error=account_disabled`);
        }
      }

      const authUser = await this.authService.me(userRow.id);
      const tokens = await this.authService.issueTokens(authUser, {
        ip: req.ip,
        userAgent: req.headers['user-agent'],
      });

      const maxAgeMs = parseTtl(process.env.JWT_REFRESH_TTL ?? '7d') * 1000;
      res.cookie(REFRESH_COOKIE, tokens.refreshToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/api/auth',
        maxAge: maxAgeMs,
      });

      return res.redirect(
        `${frontendUrl}/auth/google/success#token=${tokens.accessToken}&expiresIn=${tokens.accessExpiresIn}`,
      );
    } catch (err) {
      this.logger.warn({ err }, 'Google OAuth callback error');
      return res.redirect(`${frontendUrl}/login?error=google_auth_failed`);
    }
  }
}

function parseTtl(spec: string): number {
  const m = /^(\d+)([smhd])$/.exec(spec);
  if (!m) return 604800;
  return Number(m[1]) * { s: 1, m: 60, h: 3600, d: 86400 }[m[2] as 's' | 'm' | 'h' | 'd'];
}
