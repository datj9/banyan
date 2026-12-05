import { describe, expect, it } from 'vitest';
import { visibleTabs } from '@/components/app-shell';

describe('report navigation', () => {
  it('shows dedicated report links instead of the retired generic reports page', () => {
    const tabs = visibleTabs((key) => key === 'admin.reports');
    const reports = tabs.find((tab) => tab.id === 'reports');

    expect(reports?.to).toBe('/admin/reimbursement-report');
    expect(reports?.children?.map((child) => child.to)).toEqual([
      '/admin/reimbursement-report',
      '/admin/travel-report',
      '/admin/reports/leave',
      '/admin/reports/leave-balance',
    ]);
    expect(reports?.children?.some((child) => child.to === '/admin/reports')).toBe(false);
  });
});

describe('employee dashboard navigation', () => {
  it('shows leave-calendar as a child of admin-dashboard tab', () => {
    const tabs = visibleTabs((key) => key === 'admin.employees');
    const dash = tabs.find((tab) => tab.id === 'admin-dashboard');

    expect(dash).toBeDefined();
    const childIds = dash?.children?.map((c) => c.id) ?? [];
    expect(childIds).toContain('leave-calendar');

    const calChild = dash?.children?.find((c) => c.id === 'leave-calendar');
    expect(calChild?.to).toBe('/admin/leave-calendar');
  });
});

describe('More / profile tab active state', () => {
  it('does NOT activate More when navigating to /admin/dashboard', () => {
    // Grant all relevant route keys so all tabs appear
    const tabs = visibleTabs(() => true);
    const more = tabs.find((tab) => tab.id === 'profile');
    expect(more).toBeDefined();
    // The More tab must NOT match the admin dashboard path
    expect(more!.match('/admin/dashboard')).toBe(false);
  });

  it('does NOT activate More when navigating to /admin/leave-calendar', () => {
    const tabs = visibleTabs(() => true);
    const more = tabs.find((tab) => tab.id === 'profile');
    expect(more!.match('/admin/leave-calendar')).toBe(false);
  });

  it('activates the admin-dashboard tab when navigating to /admin/dashboard', () => {
    const tabs = visibleTabs(() => true);
    const dash = tabs.find((tab) => tab.id === 'admin-dashboard');
    expect(dash!.match('/admin/dashboard')).toBe(true);
  });

  it('does NOT activate More when navigating to /calendar-sync (employee calendar sync)', () => {
    const tabs = visibleTabs(() => true);
    const more = tabs.find((tab) => tab.id === 'profile');
    expect(more!.match('/calendar-sync')).toBe(false);
  });
});
