import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import type { Observable } from 'rxjs';
import type { Request } from 'express';
import { StepUpTokenService } from '@/auth/step-up-token';

interface StepUpAwareRequest extends Request {
  user?: { id: string };
  stepUpAgeSec?: number;
}

/**
 * Read-only step-up context (HR-42). If a request carries a valid `X-Step-Up`
 * header bound to the authenticated actor, stamp `req.stepUpAgeSec` so the audit
 * trail records how recently the actor proved a second factor (mfaAgeSec).
 *
 * NEVER blocks: a missing, malformed, expired, or mismatched token simply leaves
 * `stepUpAgeSec` undefined. Hard-gating is StepUpGuard's job, opt-in per route.
 * Registered globally so every audited read benefits without per-route wiring.
 */
@Injectable()
export class StepUpContextInterceptor implements NestInterceptor {
  constructor(private readonly stepUpTokens: StepUpTokenService) {}

  async intercept(ctx: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const req = ctx.switchToHttp().getRequest<StepUpAwareRequest>();
    const header = req.headers['x-step-up'];
    const token = Array.isArray(header) ? header[0] : header;

    if (token && req.user?.id) {
      try {
        const payload = await this.stepUpTokens.verify(token);
        const ageSec = Math.floor(Date.now() / 1000) - payload.steppedUpAt;
        // Only trust a token bound to this actor with a sane, non-negative age.
        if (payload.sub === req.user.id && ageSec >= 0) {
          req.stepUpAgeSec = ageSec;
        }
      } catch {
        // Non-blocking: leave stepUpAgeSec undefined on any verification failure.
      }
    }

    return next.handle();
  }
}
