import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { STEP_UP_MAX_AGE_METADATA } from '@/auth/require-step-up.decorator';
import { StepUpTokenService } from '@/auth/step-up-token';

interface AuthedUser {
  id: string;
}

/**
 * Hard-gates a route on a fresh TOTP step-up (HR-42). Reads the `@RequireStepUp`
 * metadata; if absent the route is unaffected. Otherwise the caller must send a
 * valid `X-Step-Up` header bound to their own user id and stepped up within the
 * configured window. Any failure → 403, with the reason kept generic.
 *
 * Place AFTER JwtAuthGuard in @UseGuards so req.user is populated. Not wired to
 * any route yet — exported for when the web step-up prompt lands.
 */
@Injectable()
export class StepUpGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly stepUpTokens: StepUpTokenService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const maxAgeSec = this.reflector.getAllAndOverride<number | undefined>(
      STEP_UP_MAX_AGE_METADATA,
      [ctx.getHandler(), ctx.getClass()],
    );
    if (maxAgeSec === undefined) return true; // route doesn't require step-up

    const req = ctx.switchToHttp().getRequest<Request & { user?: AuthedUser }>();
    const userId = req.user?.id;
    if (!userId) throw new ForbiddenException('step-up required');

    const header = req.headers['x-step-up'];
    const token = Array.isArray(header) ? header[0] : header;
    if (!token) throw new ForbiddenException('step-up required');

    let payload;
    try {
      payload = await this.stepUpTokens.verify(token);
    } catch {
      throw new ForbiddenException('step-up required');
    }

    // Bind the step-up to the authenticated actor — a token minted for someone
    // else must never satisfy this user's gate.
    if (payload.sub !== userId) throw new ForbiddenException('step-up required');

    const ageSec = Math.floor(Date.now() / 1000) - payload.steppedUpAt;
    if (ageSec > maxAgeSec || ageSec < 0) throw new ForbiddenException('step-up expired');

    return true;
  }
}
