import { describe, it, expect } from 'vitest';
import { requestedDays, DAY_PORTIONS, type DayPortion } from '@/lib/leave';

describe('requestedDays (web helper)', () => {
  it('returns 0.5 for first_half portion', () => {
    expect(requestedDays('2026-06-01', '2026-06-01', 'first_half')).toBe(0.5);
  });

  it('returns 0.5 for second_half portion', () => {
    expect(requestedDays('2026-06-01', '2026-06-01', 'second_half')).toBe(0.5);
  });

  it('returns 1 for single-day full request', () => {
    expect(requestedDays('2026-06-01', '2026-06-01', 'full')).toBe(1);
  });

  it('counts weekdays for multi-day full request', () => {
    expect(requestedDays('2026-06-01', '2026-06-05', 'full')).toBe(5);
  });

  it('excludes weekends for multi-day full request', () => {
    expect(requestedDays('2026-06-01', '2026-06-07', 'full')).toBe(5);
  });

  it('mirrors API requestedDays for equivalent inputs (full multi-day)', () => {
    // 3-day range: 2026-05-04 to 2026-05-06 = 3 days
    expect(requestedDays('2026-05-04', '2026-05-06', 'full')).toBe(3);
  });

  // ─── Additional edge cases ───────────────────────────────────────────────

  it('start first_half counts the start weekday as 0.5', () => {
    expect(requestedDays('2026-06-01', '2026-06-05', 'first_half')).toBe(4.5);
  });

  it('end second_half counts the end weekday as 0.5', () => {
    expect(requestedDays('2026-06-01', '2026-06-05', 'full', 'second_half')).toBe(4.5);
  });

  it('start first_half and end second_half count both boundary weekdays as 0.5', () => {
    expect(requestedDays('2026-06-01', '2026-06-05', 'first_half', 'second_half')).toBe(4);
  });

  it('first_half and second_half produce identical costs (AC2.5)', () => {
    const first = requestedDays('2026-07-15', '2026-07-15', 'first_half');
    const second = requestedDays('2026-07-15', '2026-07-15', 'second_half');
    expect(first).toBe(second);
    expect(first).toBe(0.5);
  });

  it('2-day full span returns 2', () => {
    expect(requestedDays('2026-06-10', '2026-06-11', 'full')).toBe(2);
  });

  it('year-crossing full span: Dec 31 → Jan 1 = 2 days', () => {
    expect(requestedDays('2026-12-31', '2027-01-01', 'full')).toBe(2);
  });
});

// ─── balance projection — simulates the form panel behaviour ─────────────────

/**
 * The projected balance displayed in LeaveNew is:
 *   projectedBalance = balanceRow.balance - requestedDays(startDate, endDate, startDayPortion, endDayPortion)
 *
 * Tests verify the pure helper's contribution to that computation (AC1.2).
 */
describe('requestedDays used as projection delta (AC1.2)', () => {
  const currentBalance = 10;

  it('projects 9.5 after first_half request', () => {
    const delta = requestedDays('2026-06-10', '2026-06-10', 'first_half');
    expect(currentBalance - delta).toBe(9.5);
  });

  it('projects 9.5 after second_half request', () => {
    const delta = requestedDays('2026-06-10', '2026-06-10', 'second_half');
    expect(currentBalance - delta).toBe(9.5);
  });

  it('projects 9 after single full-day request', () => {
    const delta = requestedDays('2026-06-10', '2026-06-10', 'full');
    expect(currentBalance - delta).toBe(9);
  });

  it('projects 7 after 3-weekday full request', () => {
    const delta = requestedDays('2026-06-10', '2026-06-14', 'full');
    expect(currentBalance - delta).toBe(7);
  });

  it('projects 6 after 5-weekday request with first_half start and second_half end', () => {
    const delta = requestedDays('2026-06-01', '2026-06-05', 'first_half', 'second_half');
    expect(currentBalance - delta).toBe(6);
  });

  it('projected balance can go negative (balance 0 − 0.5 = −0.5)', () => {
    const balance = 0;
    const delta = requestedDays('2026-06-10', '2026-06-10', 'first_half');
    expect(balance - delta).toBe(-0.5);
  });
});

// ─── Holiday exclusion — web parity with API (HR-9) ──────────────────────────

describe('requestedDays — holiday exclusion (web parity HR-9)', () => {
  // June 1 2026 = Monday, June 7 = Sunday (5 weekdays Mon–Fri)

  it('holiday in middle of range is excluded', () => {
    const holidays = new Set(['2026-06-04']); // Thursday
    expect(requestedDays('2026-06-01', '2026-06-05', 'full', 'full', holidays)).toBe(4);
  });

  it('holiday on start boundary is excluded', () => {
    const holidays = new Set(['2026-06-01']); // Monday
    expect(requestedDays('2026-06-01', '2026-06-05', 'full', 'full', holidays)).toBe(4);
  });

  it('holiday on end boundary is excluded', () => {
    const holidays = new Set(['2026-06-05']); // Friday
    expect(requestedDays('2026-06-01', '2026-06-05', 'full', 'full', holidays)).toBe(4);
  });

  it('single-day holiday returns 0.5 minimum', () => {
    const holidays = new Set(['2026-06-01']);
    expect(requestedDays('2026-06-01', '2026-06-01', 'full', 'full', holidays)).toBe(0.5);
  });

  it('holiday + weekend both excluded', () => {
    const holidays = new Set(['2026-06-03']); // Wednesday
    expect(requestedDays('2026-06-01', '2026-06-07', 'full', 'full', holidays)).toBe(4);
  });

  it('combined boundary portions + holiday', () => {
    // start=first_half, end=second_half, Wednesday is holiday → 0.5 + 1 + 0 + 1 + 0.5 = 3
    const holidays = new Set(['2026-06-03']);
    expect(requestedDays('2026-06-01', '2026-06-05', 'first_half', 'second_half', holidays)).toBe(
      3,
    );
  });

  it('empty holiday set produces no exclusions', () => {
    expect(requestedDays('2026-06-01', '2026-06-05', 'full', 'full', new Set())).toBe(5);
  });
});

// ─── Half-day boundary on holiday — web parity with API (HR-9 review fix) ───

describe('requestedDays — half-day boundary on holiday (web parity HR-9 review fix)', () => {
  // June 1 2026 = Monday (used as the holiday boundary start)

  it('first_half on start-day holiday in multi-day span still counts 0.5', () => {
    // start=Mon(holiday), end=Wed, startDayPortion=first_half
    // Mon(holiday, first_half)=0.5 + Tue=1 + Wed=1 = 2.5
    const holidays = new Set(['2026-06-01']); // Monday
    expect(requestedDays('2026-06-01', '2026-06-03', 'first_half', 'full', holidays)).toBe(2.5);
  });

  it('second_half on end-day holiday in multi-day span still counts 0.5', () => {
    // start=Mon, end=Fri(holiday), endDayPortion=second_half
    // Mon=1 + Tue=1 + Wed=1 + Thu=1 + Fri(holiday, second_half)=0.5 = 4.5
    const holidays = new Set(['2026-06-05']); // Friday
    expect(requestedDays('2026-06-01', '2026-06-05', 'full', 'second_half', holidays)).toBe(4.5);
  });

  it('single-day holiday with first_half counts 0.5', () => {
    const holidays = new Set(['2026-06-01']);
    expect(requestedDays('2026-06-01', '2026-06-01', 'first_half', 'full', holidays)).toBe(0.5);
  });

  it('single-day holiday with full returns 0.5 minimum', () => {
    const holidays = new Set(['2026-06-01']);
    expect(requestedDays('2026-06-01', '2026-06-01', 'full', 'full', holidays)).toBe(0.5);
  });
});

// ─── DAY_PORTIONS constant ────────────────────────────────────────────────────

describe('DAY_PORTIONS web constant', () => {
  it('has exactly 3 members', () => {
    expect(DAY_PORTIONS).toHaveLength(3);
  });

  it('contains full, first_half, second_half', () => {
    expect(DAY_PORTIONS).toContain('full');
    expect(DAY_PORTIONS).toContain('first_half');
    expect(DAY_PORTIONS).toContain('second_half');
  });

  it('all members are non-empty strings', () => {
    for (const portion of DAY_PORTIONS) {
      expect(typeof portion).toBe('string');
      expect(portion.length).toBeGreaterThan(0);
    }
  });

  it('can be used as a type-safe iteration source', () => {
    const results = DAY_PORTIONS.map((portion: DayPortion) =>
      requestedDays('2026-06-01', '2026-06-01', portion),
    );
    // full=1, first_half=0.5, second_half=0.5
    expect(results).toEqual([1, 0.5, 0.5]);
  });
});
