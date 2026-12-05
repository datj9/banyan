import { Injectable, Inject, OnModuleInit } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { roleRoutePermissions, permissionAuditLog } from '@/db/schema';
import type { AppRole } from '@/hr/roles.decorator';
import { ROLES, CATALOG_KEYS, DEFAULT_ROLE_ROUTES } from '@/permissions/route-catalog';

export { CATALOG_KEYS, DEFAULT_ROLE_ROUTES } from '@/permissions/route-catalog';

@Injectable()
export class PermissionsService implements OnModuleInit {
  private readonly cache = new Map<AppRole, Set<string>>();

  constructor(@Inject(DB) private readonly db: Db) {}

  async onModuleInit(): Promise<void> {
    // Always upsert defaults so that new RouteKeys added to DEFAULT_ROLE_ROUTES
    // (e.g. action-level keys in migration 0044) are granted even when the
    // table already has rows from a previous bootstrap or manual SQL migration.
    await this.bootstrap();
  }

  private async loadCache(): Promise<void> {
    const rows = await this.db.select().from(roleRoutePermissions);
    this.cache.clear();
    for (const row of rows) {
      const existing = this.cache.get(row.role) ?? new Set<string>();
      existing.add(row.routeKey);
      this.cache.set(row.role, existing);
    }
  }

  private isCacheEmpty(): boolean {
    for (const roleSet of this.cache.values()) {
      if (roleSet.size > 0) return false;
    }
    return true;
  }

  private async bootstrap(): Promise<void> {
    const values: { role: AppRole; routeKey: string }[] = [];
    for (const [role, keys] of Object.entries(DEFAULT_ROLE_ROUTES)) {
      for (const key of keys) {
        values.push({ role: role as AppRole, routeKey: key });
      }
    }
    if (values.length > 0) {
      await this.db.insert(roleRoutePermissions).values(values).onConflictDoNothing();
    }
    await this.loadCache();
  }

  getRoutesForRole(role: AppRole): ReadonlySet<string> {
    return this.cache.get(role) ?? new Set<string>();
  }

  async getMatrix(): Promise<Record<AppRole, string[]>> {
    const result = {} as Record<AppRole, string[]>;
    for (const role of ROLES) {
      result[role] = Array.from(this.getRoutesForRole(role));
    }
    return result;
  }

  async setRoleRoutes(
    role: AppRole,
    routeKeys: string[],
    actorUserId: string,
    actorEmail: string,
  ): Promise<void> {
    const currentKeys = this.getRoutesForRole(role);
    const newKeys = new Set(routeKeys.filter((key) => CATALOG_KEYS.has(key)));
    const toAdd = [...newKeys].filter((key) => !currentKeys.has(key));
    const toRemove = [...currentKeys].filter((key) => !newKeys.has(key));

    await this.db.transaction(async (tx) => {
      for (const key of toRemove) {
        await tx
          .delete(roleRoutePermissions)
          .where(and(eq(roleRoutePermissions.role, role), eq(roleRoutePermissions.routeKey, key)));
        await tx.insert(permissionAuditLog).values({
          actorUserId,
          actorEmail,
          role,
          routeKey: key,
          action: 'revoke',
        });
      }
      for (const key of toAdd) {
        await tx.insert(roleRoutePermissions).values({ role, routeKey: key }).onConflictDoNothing();
        await tx.insert(permissionAuditLog).values({
          actorUserId,
          actorEmail,
          role,
          routeKey: key,
          action: 'grant',
        });
      }
    });

    await this.loadCache();
  }
}
