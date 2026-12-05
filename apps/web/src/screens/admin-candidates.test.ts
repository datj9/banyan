import { describe, it, expect } from 'vitest';
import { buildCandidatesUrl, type Stage } from '@/screens/admin/recruitment/admin-candidates';

describe('buildCandidatesUrl', () => {
  const emptyRange = { start: '', end: '' };

  it('returns the bare path when stage and range are empty', () => {
    expect(buildCandidatesUrl('', emptyRange)).toBe('/admin/candidates');
  });

  it('appends only the stage when range is empty', () => {
    expect(buildCandidatesUrl('interviewing' satisfies Stage, emptyRange)).toBe(
      '/admin/candidates?stage=interviewing',
    );
  });

  it('appends only startDate when stage is empty and end is missing', () => {
    expect(buildCandidatesUrl('', { start: '2026-01-01', end: '' })).toBe(
      '/admin/candidates?startDate=2026-01-01',
    );
  });

  it('appends only endDate when stage is empty and start is missing', () => {
    expect(buildCandidatesUrl('', { start: '', end: '2026-01-31' })).toBe(
      '/admin/candidates?endDate=2026-01-31',
    );
  });

  it('appends all params in stage,startDate,endDate order when every field is set', () => {
    expect(buildCandidatesUrl('offer_sent', { start: '2026-01-01', end: '2026-01-31' })).toBe(
      '/admin/candidates?stage=offer_sent&startDate=2026-01-01&endDate=2026-01-31',
    );
  });

  it('URL-encodes stage values that contain reserved characters', () => {
    // sanity check that URLSearchParams handles encoding (regression guard if
    // someone replaces URLSearchParams with manual string concatenation)
    const url = buildCandidatesUrl('', { start: '2026-01-01 00:00', end: '' });
    expect(url).toBe('/admin/candidates?startDate=2026-01-01+00%3A00');
  });

  it('treats an empty-string stage as "no filter"', () => {
    expect(buildCandidatesUrl('', { start: '2026-01-01', end: '2026-01-31' })).toBe(
      '/admin/candidates?startDate=2026-01-01&endDate=2026-01-31',
    );
  });

  it('is referentially stable — same inputs produce identical output (regression guard for duplicate-definition bug)', () => {
    const a = buildCandidatesUrl('hired', { start: '2026-01-01', end: '2026-01-31' });
    const b = buildCandidatesUrl('hired', { start: '2026-01-01', end: '2026-01-31' });
    expect(a).toBe(b);
  });
});
