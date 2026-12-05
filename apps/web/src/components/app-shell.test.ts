import { describe, it, expect } from 'vitest';
import { visibleTabs } from '@/components/app-shell';

describe('visibleTabs', () => {
  it('returns no tabs when hasRoute always returns false', () => {
    const tabs = visibleTabs(() => false);
    expect(tabs).toHaveLength(0);
  });

  it('includes a simple tab when its routeKey is granted', () => {
    const tabs = visibleTabs((key) => key === 'home');
    const ids = tabs.map((t) => t.id);
    expect(ids).toContain('home');
  });

  it('excludes a simple tab when its routeKey is not granted', () => {
    const tabs = visibleTabs((key) => key === 'home');
    const ids = tabs.map((t) => t.id);
    expect(ids).not.toContain('leave');
    expect(ids).not.toContain('approvals');
  });

  it('includes a group tab when at least one child is granted', () => {
    const tabs = visibleTabs((key) => key === 'admin.candidates');
    const recruitmentTab = tabs.find((t) => t.id === 'recruitment');
    expect(recruitmentTab).toBeDefined();
  });

  it('excludes a group tab when no children are granted', () => {
    const tabs = visibleTabs((key) => key === 'home');
    const recruitmentTab = tabs.find((t) => t.id === 'recruitment');
    expect(recruitmentTab).toBeUndefined();
  });

  it('filters group children to only granted keys', () => {
    const tabs = visibleTabs((key) => key === 'admin.jobOpenings' || key === 'admin.candidates');
    const recruitmentTab = tabs.find((t) => t.id === 'recruitment');
    expect(recruitmentTab).toBeDefined();
    const childIds = recruitmentTab?.children?.map((c) => c.id) ?? [];
    expect(childIds).toContain('job-openings');
    expect(childIds).toContain('candidates');
    expect(childIds).not.toContain('interviews');
    expect(childIds).not.toContain('pipeline');
  });

  it('returns all tabs when hasRoute always returns true', () => {
    const tabs = visibleTabs(() => true);
    // FULL_NAV has 18 top-level entries (my-interviews + reports hub + account + org-settings + notifications added)
    expect(tabs.length).toBe(18);
  });

  it('includes the permissions tab when admin.permissions is granted', () => {
    const tabs = visibleTabs((key) => key === 'admin.permissions');
    const ids = tabs.map((t) => t.id);
    expect(ids).toContain('permissions');
  });
});
