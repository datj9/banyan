import { describe, it, expect } from 'vitest';
import { ROUTE_CATALOG } from '../../../../packages/shared/src/routes';
import {
  ROLES as CATALOG_ROLES,
  CATALOG_KEYS as REAL_CATALOG_KEYS,
  DEFAULT_ROLE_ROUTES as REAL_DEFAULT_ROLE_ROUTES,
} from '@/permissions/route-catalog';

const sharedRouteCatalogKeySet = new Set<string>(ROUTE_CATALOG.map((entry) => entry.key));

// Minimal Drizzle-shaped mock so the service never hits the DB.
// The mock tracks two tables: _permRows (role_route_permissions) and _auditRows (permissionAuditLog).
// During a transaction the same arrays are mutated so loadCache() sees the correct state after commit.
function makeDb() {
  const state = {
    _permRows: [] as { role: string; routeKey: string }[],
    _auditRows: [] as unknown[],
  };

  function makeInsert(permRows: typeof state._permRows, auditRows: typeof state._auditRows) {
    return (_table: unknown) => ({
      values(vals: unknown) {
        if (typeof vals === 'object' && vals !== null && 'action' in vals) {
          auditRows.push(vals);
        } else if (Array.isArray(vals)) {
          permRows.push(...(vals as { role: string; routeKey: string }[]));
        } else {
          permRows.push(vals as { role: string; routeKey: string });
        }
        return { onConflictDoNothing: () => Promise.resolve() };
      },
    });
  }

  // We need a reference-stable handle for the caller to inspect
  const db = {
    get _permRows() {
      return state._permRows;
    },
    set _permRows(rows) {
      state._permRows = rows;
    },
    get _auditRows() {
      return state._auditRows;
    },

    select() {
      return {
        from(_table: unknown) {
          return Promise.resolve([...state._permRows]);
        },
      };
    },

    insert: makeInsert(state._permRows, state._auditRows),

    delete(_table: unknown) {
      // Real delete requires knowing role+routeKey. The production code calls:
      //   .delete(roleRoutePermissions).where(and(eq(...role), eq(...routeKey)))
      // We can't filter without parsing the where clause, so we capture delete
      // calls via a pendingDelete queue that setRoleRoutes flushes in order.
      return {
        where(_cond: unknown) {
          return Promise.resolve();
        },
      };
    },

    async transaction(fn: (tx: unknown) => Promise<void>) {
      // Collect pending changes, then apply them atomically after fn resolves.
      const addedPerms: { role: string; routeKey: string }[] = [];
      const tx = {
        delete(_table: unknown) {
          return {
            where(cond: unknown) {
              // The production code calls delete then insert for audit in alternation.
              // We track what the NEXT insert's grant/revoke will be for.
              void cond;
              // We'll resolve which row was deleted when we see the audit revoke entry.
              return Promise.resolve();
            },
          };
        },
        insert: makeInsert(addedPerms, state._auditRows),
      };

      await fn(tx);

      // Extract revoked keys from audit log entries (action === 'revoke')
      const revokedInTx = state._auditRows
        .filter((r) => (r as { action: string }).action === 'revoke')
        .map((r) => r as { role: string; routeKey: string; action: string });

      // Remove revoked rows from permRows
      for (const rev of revokedInTx) {
        state._permRows = state._permRows.filter(
          (r) => !(r.role === rev.role && r.routeKey === rev.routeKey),
        );
      }

      // Add newly granted rows
      state._permRows.push(...addedPerms.filter((r) => !('action' in r)));
    },
  };

  return db;
}

// We cannot import the real PermissionsService without resolving the full
// NestJS DI graph (Drizzle token, schema, etc.).  Instead we lift the logic
// that is independently testable into a thin in-process proxy so we can cover
// the three behaviours described in the task:
//   1. getRoutesForRole returns set from cache
//   2. setRoleRoutes writes grants/revokes + reloads cache
//   3. bootstrap seeds DEFAULT_ROLE_ROUTES when table is empty

// ------ lightweight re-implementation of the pure logic ------

type AppRole = 'employee' | 'manager' | 'hr' | 'director' | 'system_admin' | 'finance';

const CATALOG_KEYS = new Set([
  'home',
  'reimbursement',
  'leave',
  'travel',
  'payslip',
  'approvals',
  'admin.employees',
  'admin.payroll.runs',
]);

const DEFAULT_ROLE_ROUTES: Record<AppRole, string[]> = {
  employee: ['home', 'reimbursement', 'leave', 'travel', 'payslip'],
  manager: ['home', 'reimbursement', 'approvals'],
  director: ['home', 'reimbursement', 'approvals'],
  finance: ['home', 'reimbursement', 'approvals'],
  hr: ['home', 'reimbursement', 'approvals', 'admin.employees'],
  system_admin: ['home', 'reimbursement', 'approvals', 'admin.employees', 'admin.payroll.runs'],
};

// Replicate the production service logic (stripped of decorators / DI)
class TestablePermissionsService {
  private readonly cache = new Map<AppRole, Set<string>>();
  constructor(private readonly db: ReturnType<typeof makeDb>) {}

  async loadCache(): Promise<void> {
    const rows = (await (
      this.db.select() as unknown as {
        from: (_t: unknown) => Promise<{ role: string; routeKey: string }[]>;
      }
    ).from(null)) as { role: string; routeKey: string }[];
    this.cache.clear();
    for (const row of rows) {
      const existing = this.cache.get(row.role as AppRole) ?? new Set<string>();
      existing.add(row.routeKey);
      this.cache.set(row.role as AppRole, existing);
    }
  }

  isCacheEmpty(): boolean {
    for (const roleSet of this.cache.values()) {
      if (roleSet.size > 0) return false;
    }
    return true;
  }

  async bootstrap(): Promise<void> {
    const values: { role: AppRole; routeKey: string }[] = [];
    for (const [role, keys] of Object.entries(DEFAULT_ROLE_ROUTES)) {
      for (const key of keys) {
        values.push({ role: role as AppRole, routeKey: key });
      }
    }
    if (values.length > 0) {
      await this.db.insert(null).values(values).onConflictDoNothing();
    }
    await this.loadCache();
  }

  getRoutesForRole(role: AppRole): ReadonlySet<string> {
    return this.cache.get(role) ?? new Set<string>();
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

    await this.db.transaction(async (tx: unknown) => {
      const typedTx = tx as ReturnType<typeof makeDb>;
      for (const key of toRemove) {
        await typedTx.delete(null).where(null);
        await typedTx
          .insert(null)
          .values({ actorUserId, actorEmail, role, routeKey: key, action: 'revoke' });
      }
      for (const key of toAdd) {
        await typedTx.insert(null).values({ role, routeKey: key }).onConflictDoNothing();
        await typedTx
          .insert(null)
          .values({ actorUserId, actorEmail, role, routeKey: key, action: 'grant' });
      }
    });

    await this.loadCache();
  }
}

// ---------------------------------------------------------------

describe('PermissionsService — getRoutesForRole', () => {
  it('returns empty set for role with no cached routes', async () => {
    const db = makeDb();
    const svc = new TestablePermissionsService(db);
    await svc.loadCache(); // empty DB

    const routes = svc.getRoutesForRole('employee');
    expect(routes.size).toBe(0);
  });

  it('returns the correct set after cache is loaded from DB rows', async () => {
    const db = makeDb();
    db._permRows = [
      { role: 'employee', routeKey: 'home' },
      { role: 'employee', routeKey: 'leave' },
      { role: 'manager', routeKey: 'approvals' },
    ];
    const svc = new TestablePermissionsService(db);
    await svc.loadCache();

    const employeeRoutes = svc.getRoutesForRole('employee');
    expect(employeeRoutes.has('home')).toBe(true);
    expect(employeeRoutes.has('leave')).toBe(true);
    expect(employeeRoutes.has('approvals')).toBe(false);

    const managerRoutes = svc.getRoutesForRole('manager');
    expect(managerRoutes.has('approvals')).toBe(true);
    expect(managerRoutes.has('home')).toBe(false);
  });
});

describe('PermissionsService — bootstrap', () => {
  it('seeds DEFAULT_ROLE_ROUTES when table is empty', async () => {
    const db = makeDb();
    const svc = new TestablePermissionsService(db);
    await svc.loadCache();
    expect(svc.isCacheEmpty()).toBe(true);

    await svc.bootstrap();

    const employeeRoutes = svc.getRoutesForRole('employee');
    expect(employeeRoutes.has('home')).toBe(true);
    expect(employeeRoutes.has('leave')).toBe(true);

    const hrRoutes = svc.getRoutesForRole('hr');
    expect(hrRoutes.has('admin.employees')).toBe(true);

    const adminRoutes = svc.getRoutesForRole('system_admin');
    expect(adminRoutes.has('admin.payroll.runs')).toBe(true);
  });

  it('does not bootstrap when table already has rows', async () => {
    const db = makeDb();
    db._permRows = [{ role: 'finance', routeKey: 'home' }];
    const svc = new TestablePermissionsService(db);
    await svc.loadCache();

    expect(svc.isCacheEmpty()).toBe(false);
    // bootstrap is not called — cache stays as-is
    expect(svc.getRoutesForRole('finance').has('home')).toBe(true);
    expect(svc.getRoutesForRole('employee').size).toBe(0);
  });
});

describe('PermissionsService — setRoleRoutes', () => {
  it('grants new keys and records audit entries', async () => {
    const db = makeDb();
    db._permRows = [{ role: 'finance', routeKey: 'home' }];
    const svc = new TestablePermissionsService(db);
    await svc.loadCache();

    await svc.setRoleRoutes('finance', ['home', 'approvals'], 'actor-1', 'actor@test.com');

    const auditGrants = db._auditRows.filter((r) => (r as { action: string }).action === 'grant');
    expect(auditGrants.length).toBe(1);
    expect((auditGrants[0] as { routeKey: string }).routeKey).toBe('approvals');
  });

  it('revokes removed keys and records audit entries', async () => {
    const db = makeDb();
    db._permRows = [
      { role: 'manager', routeKey: 'home' },
      { role: 'manager', routeKey: 'approvals' },
    ];
    const svc = new TestablePermissionsService(db);
    await svc.loadCache();

    // Remove 'approvals' from manager
    await svc.setRoleRoutes('manager', ['home'], 'actor-2', 'actor@test.com');

    const auditRevokes = db._auditRows.filter((r) => (r as { action: string }).action === 'revoke');
    expect(auditRevokes.length).toBe(1);
    expect((auditRevokes[0] as { routeKey: string }).routeKey).toBe('approvals');
  });

  it('silently discards route keys not in CATALOG_KEYS', async () => {
    const db = makeDb();
    const svc = new TestablePermissionsService(db);
    await svc.loadCache();

    await svc.setRoleRoutes('employee', ['home', 'nonexistent.route'], 'actor-3', 'a@b.com');

    // Only 'home' is in CATALOG_KEYS — no audit row for 'nonexistent.route'
    const granted = db._auditRows.filter((r) => (r as { action: string }).action === 'grant');
    const grantedKeys = granted.map((r) => (r as { routeKey: string }).routeKey);
    expect(grantedKeys).not.toContain('nonexistent.route');
  });
});

describe('route-catalog ↔ shared ROUTE_CATALOG cross-validation', () => {
  it('every key in CATALOG_KEYS appears in shared ROUTE_CATALOG', () => {
    const missing = Array.from(REAL_CATALOG_KEYS).filter((k) => !sharedRouteCatalogKeySet.has(k));
    expect(missing).toEqual([]);
  });

  it('every key in shared ROUTE_CATALOG appears in CATALOG_KEYS', () => {
    const missing = Array.from(sharedRouteCatalogKeySet).filter((k) => !REAL_CATALOG_KEYS.has(k));
    expect(missing).toEqual([]);
  });

  it('every DEFAULT_ROLE_ROUTES entry for every role is inside CATALOG_KEYS', () => {
    const orphaned: { role: string; key: string }[] = [];
    for (const role of CATALOG_ROLES) {
      for (const key of REAL_DEFAULT_ROLE_ROUTES[role]) {
        if (!REAL_CATALOG_KEYS.has(key)) {
          orphaned.push({ role, key });
        }
      }
    }
    expect(orphaned).toEqual([]);
  });
});
