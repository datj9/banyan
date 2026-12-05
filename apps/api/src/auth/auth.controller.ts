import {
  Controller,
  Post,
  Body,
  Req,
  Res,
  Get,
  UseGuards,
  HttpCode,
  UnauthorizedException,
} from '@nestjs/common';
import { Throttle, minutes, hours } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { ApiBearerAuth, ApiTags, ApiOperation } from '@nestjs/swagger';
import { AuthService, type AuthUser } from '@/auth/auth.service';
import {
  LoginDto,
  RegisterDto,
  ChangePasswordDto,
  VerifyEnableTotpDto,
  DisableTotpDto,
  StepUpDto,
} from '@/auth/dto';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { StepUpTokenService, STEP_UP_TOKEN_TTL_SECONDS } from '@/auth/step-up-token';

const REFRESH_COOKIE = 'hr_rt';

interface AuthedRequest extends Request {
  user: AuthUser;
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly stepUpTokens: StepUpTokenService,
  ) {}

  @Post('invite')
  @Throttle({ long: { limit: 10, ttl: hours(1) } })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('hr', 'director', 'system_admin')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Admin creates a new user + employee profile.' })
  async invite(@Body() dto: RegisterDto) {
    const user = await this.auth.invite(dto.email, dto.password, dto.role, {
      fullName: dto.fullName,
      jobGrade: dto.jobGrade,
      employmentStatus: dto.employmentStatus,
      salaryCurrency: dto.salaryCurrency,
      countryCode: dto.countryCode,
      managerId: dto.managerId,
      probationDays: dto.probationDays,
      costCenterId: dto.costCenterId,
      title: dto.title,
      employeeCode: dto.employeeCode,
      joinDate: dto.joinDate,
      probationEndDate: dto.probationEndDate,
      gender: dto.gender,
      dateOfBirth: dto.dateOfBirth,
      placeOfBirth: dto.placeOfBirth,
      hometown: dto.hometown,
      religion: dto.religion,
      lastEducation: dto.lastEducation,
      idCardAddress: dto.idCardAddress,
      residentialAddress: dto.residentialAddress,
      bankAccountHolderName: dto.bankAccountHolderName,
      salaryBasis: dto.salaryBasis,
      bpjsKesehatanNo: dto.bpjsKesehatanNo,
      bpjsKetenagakerjaanNo: dto.bpjsKetenagakerjaanNo,
      emergencyContactName: dto.emergencyContactName,
      emergencyContactNumber: dto.emergencyContactNumber,
      emergencyContactRelation: dto.emergencyContactRelation,
    });
    return { user };
  }

  @Post('change-password')
  @Throttle({ long: { limit: 5, ttl: hours(1) } })
  @HttpCode(204)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Change the current user's password. Revokes all refresh tokens." })
  async changePassword(
    @Req() req: AuthedRequest,
    @Body() dto: ChangePasswordDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.auth.changePassword(req.user.id, dto.currentPassword, dto.newPassword);
    res.clearCookie(REFRESH_COOKIE, { path: '/api/auth' });
  }

  @Post('login')
  // Tight per-IP limit: 5/min defends against credential stuffing while still
  // forgiving an honest typo-prone user. Overrides the global short/medium/long
  // buckets entirely (any non-overridden bucket still applies on top).
  @Throttle({ short: { limit: 5, ttl: minutes(1) } })
  @HttpCode(200)
  @ApiOperation({ summary: 'Email + password login. Sets refresh-token cookie.' })
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const user = await this.auth.verifyCredentials(dto.email, dto.password);
    const tokens = await this.auth.issueTokens(user, {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    this.setRefreshCookie(res, tokens.refreshToken);
    return {
      user,
      accessToken: tokens.accessToken,
      expiresIn: tokens.accessExpiresIn,
    };
  }

  @Post('refresh')
  @Throttle({ short: { limit: 10, ttl: minutes(1) } })
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const rt = req.cookies?.[REFRESH_COOKIE];
    if (!rt) throw new UnauthorizedException('No refresh cookie');
    const tokens = await this.auth.rotateRefresh(rt, {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    this.setRefreshCookie(res, tokens.refreshToken);
    return { accessToken: tokens.accessToken, expiresIn: tokens.accessExpiresIn };
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.revoke(req.cookies?.[REFRESH_COOKIE]);
    res.clearCookie(REFRESH_COOKIE, { path: '/api/auth' });
    return;
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  async me(@Req() req: AuthedRequest) {
    return { user: await this.auth.me(req.user.id) };
  }

  // ── TOTP / 2FA ──────────────────────────────────────────────────────────────

  @Get('totp/status')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get current TOTP enabled status for the authenticated user.' })
  async totpStatus(@Req() req: AuthedRequest) {
    return this.auth.getTotpStatus(req.user.id);
  }

  @Post('totp/setup')
  @Throttle({ long: { limit: 5, ttl: hours(1) } })
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Generate a new TOTP secret + QR code. Does NOT enable 2FA yet — call /totp/enable after scanning.',
  })
  async totpSetup(@Req() req: AuthedRequest) {
    return this.auth.setupTotp(req.user.id);
  }

  @Post('totp/enable')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @HttpCode(200)
  @ApiOperation({ summary: 'Verify TOTP code and enable 2FA. Returns one-time recovery codes.' })
  async totpEnable(@Req() req: AuthedRequest, @Body() dto: VerifyEnableTotpDto) {
    return this.auth.verifyAndEnableTotp(req.user.id, dto.secret, dto.code);
  }

  @Post('totp/disable')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @HttpCode(204)
  @ApiOperation({ summary: 'Disable 2FA. Requires current password.' })
  async totpDisable(@Req() req: AuthedRequest, @Body() dto: DisableTotpDto) {
    await this.auth.disableTotp(req.user.id, dto.currentPassword);
  }

  /**
   * Step-up (HR-42): re-verify the caller's TOTP and issue a short-lived
   * step-up token. The client returns it in the `X-Step-Up` header on sensitive
   * reads so the audit trail records `mfaAgeSec`; a future @RequireStepUp guard
   * can hard-gate routes on its freshness. 401 if 2FA isn't enabled or the code
   * is wrong — the same response either way, to avoid leaking enrolment state.
   */
  @Post('step-up')
  @Throttle({ medium: { limit: 5, ttl: minutes(1) } })
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @HttpCode(200)
  @ApiOperation({ summary: 'Re-verify TOTP and issue a short-lived step-up token.' })
  async stepUp(@Req() req: AuthedRequest, @Body() dto: StepUpDto) {
    const ok = await this.auth.verifyTotpForUser(req.user.id, dto.code);
    if (!ok) throw new UnauthorizedException('step-up verification failed');
    const steppedUpAtSec = Math.floor(Date.now() / 1000);
    const { token, expiresAt } = await this.stepUpTokens.sign(req.user.id, steppedUpAtSec);
    return { stepUpToken: token, expiresAt, ttlSeconds: STEP_UP_TOKEN_TTL_SECONDS };
  }

  private setRefreshCookie(res: Response, token: string) {
    const maxAgeMs = parseTtl(process.env.JWT_REFRESH_TTL ?? '7d') * 1000;
    res.cookie(REFRESH_COOKIE, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/api/auth',
      maxAge: maxAgeMs,
    });
  }
}

function parseTtl(spec: string): number {
  const m = /^(\d+)([smhd])$/.exec(spec);
  if (!m) return 604800;
  return Number(m[1]) * { s: 1, m: 60, h: 3600, d: 86400 }[m[2] as 's' | 'm' | 'h' | 'd'];
}
