import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';

@Injectable()
export class CronAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    const secret = process.env.CRON_SECRET;
    if (!secret) {
      // Fail closed — without CRON_SECRET set, manual triggers are disabled.
      throw new UnauthorizedException('CRON_SECRET not configured');
    }
    const auth = req.headers.authorization ?? '';
    if (auth !== `Bearer ${secret}`) {
      throw new UnauthorizedException('invalid cron token');
    }
    return true;
  }
}
