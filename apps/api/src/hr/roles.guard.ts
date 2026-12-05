import { CanActivate, ExecutionContext, Injectable, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AppRole } from '@/hr/roles.decorator';
import { ROLES_KEY } from '@/hr/roles.decorator';

interface AuthedUser {
  id: string;
  email: string;
  role: AppRole;
  /** Additional roles granted via the user_roles table. */
  extraRoles?: AppRole[];
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<AppRole[] | undefined>(ROLES_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!required || required.length === 0) return true;
    const req = ctx.switchToHttp().getRequest<{ user?: AuthedUser }>();
    const user = req.user;
    if (!user) throw new ForbiddenException();
    const effective: AppRole[] = [user.role, ...(user.extraRoles ?? [])];
    if (!required.some((r) => effective.includes(r))) {
      throw new ForbiddenException(`role ${user.role} not permitted`);
    }
    return true;
  }
}
