/**
 * Hard-scope tests for FeatureGuideService.
 *
 * The service must never include feature entries the user can't access. These
 * tests stub PermissionsService.getRoutesForRole so the unit under test is
 * isolated from the DB-backed permissions cache.
 */

import { describe, it, expect } from 'vitest';
import type { AppRole } from '@/hr/roles.decorator';
import { FeatureGuideService } from '@/feature-guide/feature-guide.service';
import { FEATURE_CATALOG } from '@/feature-guide/feature-catalog';

type RoleRoutes = Partial<Record<AppRole, string[]>>;

function makeService(roleRoutes: RoleRoutes): FeatureGuideService {
  const permissionsStub = {
    getRoutesForRole(role: AppRole): string[] {
      return roleRoutes[role] ?? [];
    },
  } as unknown as ConstructorParameters<typeof FeatureGuideService>[0];
  return new FeatureGuideService(permissionsStub);
}

describe('FeatureGuideService', () => {
  describe('resolveAccessibleRouteKeys', () => {
    it('returns sorted union of routes across all effective roles', () => {
      const service = makeService({
        employee: ['home', 'profile', 'leave'],
        finance: ['home', 'admin.reports'],
      });

      const keys = service.resolveAccessibleRouteKeys(['employee', 'finance']);

      expect(keys).toEqual(['admin.reports', 'home', 'leave', 'profile']);
    });

    it('deduplicates routes shared by multiple roles', () => {
      const service = makeService({
        employee: ['home', 'profile'],
        manager: ['home', 'team'],
      });

      const keys = service.resolveAccessibleRouteKeys(['employee', 'manager']);

      expect(keys).toEqual(['home', 'profile', 'team']);
    });
  });

  describe('scopeCatalog', () => {
    it('drops catalog entries whose route the user cannot access', () => {
      const service = makeService({});
      const scoped = service.scopeCatalog(['home', 'profile']);

      expect(Object.keys(scoped).sort()).toEqual(['home', 'profile']);
      expect(scoped['admin.reports']).toBeUndefined();
      expect(scoped['reimbursement.new']).toBeUndefined();
    });

    it('returns empty object when user has no accessible routes', () => {
      const service = makeService({});
      const scoped = service.scopeCatalog([]);
      expect(scoped).toEqual({});
    });
  });

  describe('buildPrompt — hard scope on roles', () => {
    it('employee role cannot see HR/admin features in the system prompt', () => {
      const service = makeService({
        employee: ['home', 'profile', 'leave', 'leave.new', 'reimbursement', 'reimbursement.new'],
      });

      const { systemPrompt, scopedCatalog } = service.buildPrompt({
        effectiveRoles: ['employee'],
      });

      expect(systemPrompt).toContain('Employee');
      expect(systemPrompt).toContain('Leave');
      expect(systemPrompt).toContain('Reimbursement');
      expect(systemPrompt).not.toContain('Invite employee');
      expect(systemPrompt).not.toContain('Permissions');
      expect(systemPrompt).not.toContain('Approval workflows');
      expect(scopedCatalog['admin.invite']).toBeUndefined();
      expect(scopedCatalog['admin.permissions']).toBeUndefined();
    });

    it('HR with finance as additional role sees both surfaces', () => {
      const service = makeService({
        hr: ['home', 'admin.employees', 'admin.invite', 'admin.workflows'],
        finance: ['admin.reports', 'admin.permissions'],
      });

      const { scopedCatalog } = service.buildPrompt({
        effectiveRoles: ['hr', 'finance'],
      });

      expect(scopedCatalog['admin.invite']).toBeDefined();
      expect(scopedCatalog['admin.employees']).toBeDefined();
      expect(scopedCatalog['admin.reports']).toBeDefined();
      expect(scopedCatalog['admin.permissions']).toBeDefined();
    });

    it('highlights the current screen when the route is accessible', () => {
      const service = makeService({
        employee: ['home', 'reimbursement', 'reimbursement.new'],
      });

      const { systemPrompt } = service.buildPrompt({
        effectiveRoles: ['employee'],
        currentRouteKey: 'reimbursement.new',
      });

      expect(systemPrompt).toContain('currently on the "New reimbursement" screen');
      expect(systemPrompt).toContain('reimbursement.new');
    });

    it('falls back to a neutral hint when current route is not accessible', () => {
      const service = makeService({
        employee: ['home', 'profile'],
      });

      const { systemPrompt } = service.buildPrompt({
        effectiveRoles: ['employee'],
        currentRouteKey: 'admin.permissions',
      });

      expect(systemPrompt).toContain('has not specified which screen they are on');
    });

    it('renders catalog steps with numbered list and includes gotchas when present', () => {
      const service = makeService({
        employee: ['reimbursement.new'],
      });

      const { systemPrompt } = service.buildPrompt({
        effectiveRoles: ['employee'],
      });

      const entry = FEATURE_CATALOG['reimbursement.new'];
      expect(entry).toBeDefined();
      const firstStep = entry!.howTo[0];
      expect(firstStep).toBeDefined();
      expect(systemPrompt).toContain(`1. ${firstStep!}`);
      expect(systemPrompt).toContain('Gotchas:');
    });

    it('reports an empty catalog placeholder when nothing is accessible', () => {
      const service = makeService({ employee: [] });

      const { systemPrompt, scopedCatalog } = service.buildPrompt({
        effectiveRoles: ['employee'],
      });

      expect(scopedCatalog).toEqual({});
      expect(systemPrompt).toContain('(none — this user has no accessible features');
    });

    it('includes leave ACTION instruction when leave.new is accessible', () => {
      const service = makeService({
        employee: ['leave.new'],
      });

      const { systemPrompt } = service.buildPrompt({
        effectiveRoles: ['employee'],
      });

      expect(systemPrompt).toContain('ACTION:');
      expect(systemPrompt).toContain('"kind":"create_leave"');
      expect(systemPrompt).toContain('leaveType, startDate, endDate');
      expect(systemPrompt).toContain('server submits only after the user clicks Submit');
      expect(systemPrompt).toContain('leave supporting files attach on New leave request');
    });

    it('includes reimbursement ACTION instruction when reimbursement.new is accessible', () => {
      const service = makeService({
        employee: ['reimbursement.new'],
      });

      const { systemPrompt } = service.buildPrompt({
        effectiveRoles: ['employee'],
      });

      expect(systemPrompt).toContain('ACTION:');
      expect(systemPrompt).toContain('"kind":"create_reimbursement"');
      expect(systemPrompt).toContain('category, amountIdr');
      expect(systemPrompt).toContain(
        'reimbursement receipts are uploaded/scanned on New reimbursement',
      );
    });

    it('includes travel ACTION instruction only when travel.new is accessible', () => {
      const service = makeService({
        employee: ['travel.new'],
      });

      const { systemPrompt } = service.buildPrompt({
        effectiveRoles: ['employee'],
      });

      expect(systemPrompt).toContain('ACTION:');
      expect(systemPrompt).toContain('"kind":"create_travel"');
      expect(systemPrompt).toContain('per_diem, personal_vehicle, transportation');
      expect(systemPrompt).toContain('business travel receipts are added as expense lines');
    });

    it('does NOT include ACTION instruction when no self-service create routes are accessible', () => {
      const service = makeService({
        employee: ['home', 'profile'],
      });

      const { systemPrompt } = service.buildPrompt({
        effectiveRoles: ['employee'],
      });

      expect(systemPrompt).not.toContain('ACTION:');
      expect(systemPrompt).not.toContain('create_leave');
      expect(systemPrompt).not.toContain('create_reimbursement');
      expect(systemPrompt).not.toContain('create_travel');
    });
  });
});
