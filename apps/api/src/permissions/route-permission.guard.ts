import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROUTE_KEY_METADATA } from '@/permissions/requires-route.decorator';
import { PermissionsService } from '@/permissions/permissions.service';
import type { AppRole } from '@/hr/roles.decorator';

interface AuthedUser {
  id: string;
  email: string;
  role: AppRole;
  /** Additional roles granted via the user_roles table. */
  extraRoles?: AppRole[];
}

@Injectable()
export class RoutePermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly permissions: PermissionsService,
  ) {}

  canActivate(ctx: ExecutionContext): boolean {
    const requiredKey = this.reflector.getAllAndOverride<string | undefined>(ROUTE_KEY_METADATA, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!requiredKey) return true;

    const req = ctx.switchToHttp().getRequest<{ user?: AuthedUser }>();
    const user = req.user;
    if (!user) throw new ForbiddenException();

    // system_admin (in either primary or extra roles) short-circuits the guard.
    const effective: AppRole[] = [user.role, ...(user.extraRoles ?? [])];
    if (effective.includes('system_admin')) return true;

    for (const role of effective) {
      if (this.permissions.getRoutesForRole(role).has(requiredKey)) return true;
    }
    throw new ForbiddenException(`role ${user.role} cannot access ${requiredKey}`);
  }
}
