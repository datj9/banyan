import { describe, it, expect } from 'vitest';
import { requestedDays, DAY_PORTIONS, type DayPortion, utcDate } from '@/hr/leave-accrual';
import { computeLeaveUsedDelta } from '@/hr/leave-balance-helpers';

describe('requestedDays — single-day portions', () => {
  it('first_half single day returns 0.5', () => {
    expect(requestedDays(utcDate(2026, 5, 10), utcDate(2026, 5, 10), 'first_half')).toBe(0.5);
  });

  it('second_half single day returns 0.5', () => {
    expect(requestedDays(utcDate(2026, 5, 10), utcDate(2026, 5, 10), 'second_half')).toBe(0.5);
  });

  it('first_half and second_half produce the same 0.5 cost', () => {
    const firstHalf = requestedDays(utcDate(2026, 6, 1), utcDate(2026, 6, 1), 'first_half');
    const secondHalf = requestedDays(utcDate(2026, 6, 1), utcDate(2026, 6, 1), 'second_half');
    expect(firstHalf).toBe(secondHalf);
    expect(firstHalf).toBe(0.5);
  });
});

describe('requestedDays — full day weekday count', () => {
  it('single weekday full returns 1', () => {
    expect(requestedDays(utcDate(2026, 5, 10), utcDate(2026, 5, 10), 'full')).toBe(1);
  });

  it('5-weekday span returns 5', () => {
    expect(requestedDays(utcDate(2026, 4, 4), utcDate(2026, 4, 8), 'full')).toBe(5);
  });

  it('full returns at least 0.5 for weekend-only ranges', () => {
    expect(requestedDays(utcDate(2026, 5, 6), utcDate(2026, 5, 7), 'full')).toBe(0.5);
  });

  it('year-end cross-month span excludes weekends', () => {
    const start = new Date(Date.UTC(2026, 11, 29));
    const end = new Date(Date.UTC(2027, 0, 2));
    expect(requestedDays(start, end, 'full')).toBe(4);
  });
});

describe('requestedDays — multi-day start and end portions', () => {
  const start = utcDate(2026, 5, 1);
  const end = utcDate(2026, 5, 5);

  it('start first_half counts the start weekday as 0.5', () => {
    expect(requestedDays(start, end, 'first_half')).toBe(4.5);
  });

  it('end second_half counts the end weekday as 0.5', () => {
    expect(requestedDays(start, end, 'full', 'second_half')).toBe(4.5);
  });

  it('start second_half counts the start day as 0.5', () => {
    expect(requestedDays(start, end, 'second_half', 'full')).toBe(4.5);
  });

  it('end first_half counts the end day as 0.5', () => {
    expect(requestedDays(start, end, 'full', 'first_half')).toBe(4.5);
  });

  it('start second_half and end first_half count both boundary days as 0.5', () => {
    expect(requestedDays(start, end, 'second_half', 'first_half')).toBe(4);
  });

  it('start first_half and end second_half count both boundary weekdays as 0.5', () => {
    expect(requestedDays(start, end, 'first_half', 'second_half')).toBe(4);
  });

  it('2-day span with start first_half and end second_half returns 1', () => {
    expect(
      requestedDays(utcDate(2026, 5, 10), utcDate(2026, 5, 11), 'first_half', 'second_half'),
    ).toBe(1);
  });

  it('does not charge half portions on weekend boundaries beyond the existing minimum', () => {
    expect(
      requestedDays(utcDate(2026, 5, 6), utcDate(2026, 5, 7), 'first_half', 'second_half'),
    ).toBe(0.5);
  });
});

describe('DAY_PORTIONS tuple', () => {
  it('contains exactly 3 values', () => {
    expect(DAY_PORTIONS).toHaveLength(3);
  });

  it('contains full, first_half, second_half', () => {
    expect(DAY_PORTIONS).toContain('full');
    expect(DAY_PORTIONS).toContain('first_half');
    expect(DAY_PORTIONS).toContain('second_half');
  });
});

describe('computeLeaveUsedDelta — start and end portions', () => {
  const start = new Date('2026-05-04T00:00:00.000Z');
  const end = new Date('2026-05-08T00:00:00.000Z');

  it('pending → approved full returns +days', () => {
    expect(computeLeaveUsedDelta('pending', 'approved', start, end, 'full')).toBe(5);
  });

  it('pending → approved first_half single day returns +0.5', () => {
    expect(computeLeaveUsedDelta('pending', 'approved', start, start, 'first_half')).toBe(0.5);
  });

  it('pending → approved second_half single day returns +0.5', () => {
    expect(computeLeaveUsedDelta('pending', 'approved', start, start, 'second_half')).toBe(0.5);
  });

  it('pending → approved multi-day first_half to second_half returns +4', () => {
    expect(
      computeLeaveUsedDelta('pending', 'approved', start, end, 'first_half', 'second_half'),
    ).toBe(4);
  });

  it('approved → cancelled multi-day first_half to second_half returns -4', () => {
    expect(
      computeLeaveUsedDelta('approved', 'cancelled', start, end, 'first_half', 'second_half'),
    ).toBe(-4);
  });

  it('pending → cancelled returns 0', () => {
    expect(
      computeLeaveUsedDelta('pending', 'cancelled', start, end, 'first_half', 'second_half'),
    ).toBe(0);
  });

  it('same status transition returns 0', () => {
    expect(computeLeaveUsedDelta('approved', 'approved', start, end, 'full')).toBe(0);
  });
});

describe('dayPortion default value resolution', () => {
  function resolveDayPortion(rawPortionFromDto: DayPortion | undefined): DayPortion {
    return rawPortionFromDto ?? 'full';
  }

  it('undefined dto.dayPortion resolves to full', () => {
    expect(resolveDayPortion(undefined)).toBe('full');
  });

  it('explicit first_half is preserved', () => {
    expect(resolveDayPortion('first_half')).toBe('first_half');
  });

  it('explicit second_half is preserved', () => {
    expect(resolveDayPortion('second_half')).toBe('second_half');
  });
});

function buildWorkflowContext(
  leaveType: string,
  days: number,
  startDayPortion: DayPortion,
  endDayPortion: DayPortion,
): Record<string, unknown> {
  return {
    leaveType,
    days,
    halfDay: startDayPortion !== 'full' || endDayPortion !== 'full',
    dayPortion: startDayPortion,
    startDayPortion,
    endDayPortion,
  };
}

describe('workflow context carries derived halfDay boolean', () => {
  it('full day request: halfDay=false', () => {
    const ctx = buildWorkflowContext('annual', 5, 'full', 'full');
    expect(ctx.halfDay).toBe(false);
    expect(ctx.dayPortion).toBe('full');
    expect(ctx.startDayPortion).toBe('full');
    expect(ctx.endDayPortion).toBe('full');
  });

  it('multi-day boundary half request: halfDay=true', () => {
    const ctx = buildWorkflowContext('annual', 4, 'first_half', 'second_half');
    expect(ctx.halfDay).toBe(true);
    expect(ctx.startDayPortion).toBe('first_half');
    expect(ctx.endDayPortion).toBe('second_half');
  });
});

function isWeekend(date: Date): boolean {
  const day = date.getUTCDay();
  return day === 0 || day === 6;
}

function webRequestedDays(
  startDateStr: string,
  endDateStr: string,
  startDayPortion: DayPortion,
  endDayPortion: DayPortion = 'full',
): number {
  const start = new Date(startDateStr);
  const end = new Date(endDateStr);
  const millisecondsPerDay = 24 * 60 * 60 * 1000;
  const dayCount = Math.round((end.getTime() - start.getTime()) / millisecondsPerDay) + 1;
  let weekdays = 0;

  for (let dayOffset = 0; dayOffset < dayCount; dayOffset += 1) {
    const date = new Date(start);
    date.setUTCDate(start.getUTCDate() + dayOffset);
    if (isWeekend(date)) continue;

    const isStartDay = dayOffset === 0;
    const isEndDay = dayOffset === dayCount - 1;
    if (isStartDay && startDayPortion !== 'full') {
      weekdays += 0.5;
    } else if (isEndDay && endDayPortion !== 'full') {
      weekdays += 0.5;
    } else {
      weekdays += 1;
    }
  }

  return Math.max(0.5, weekdays);
}

describe('API requestedDays and web requestedDays produce identical results', () => {
  const cases: Array<{
    start: string;
    end: string;
    startPortion: DayPortion;
    endPortion?: DayPortion;
    expected: number;
  }> = [
    { start: '2026-06-01', end: '2026-06-01', startPortion: 'first_half', expected: 0.5 },
    { start: '2026-06-01', end: '2026-06-01', startPortion: 'second_half', expected: 0.5 },
    { start: '2026-06-01', end: '2026-06-01', startPortion: 'full', expected: 1 },
    { start: '2026-05-04', end: '2026-05-08', startPortion: 'full', expected: 5 },
    { start: '2026-05-04', end: '2026-05-08', startPortion: 'first_half', expected: 4.5 },
    {
      start: '2026-05-04',
      end: '2026-05-08',
      startPortion: 'full',
      endPortion: 'second_half',
      expected: 4.5,
    },
    {
      start: '2026-05-04',
      end: '2026-05-08',
      startPortion: 'first_half',
      endPortion: 'second_half',
      expected: 4,
    },
    { start: '2026-12-31', end: '2027-01-02', startPortion: 'full', expected: 2 },
  ];

  for (const { start, end, startPortion, endPortion, expected } of cases) {
    it(`${startPortion}/${endPortion ?? 'full'} ${start}→${end} → ${expected}`, () => {
      const apiResult = requestedDays(new Date(start), new Date(end), startPortion, endPortion);
      const webResult = webRequestedDays(start, end, startPortion, endPortion);
      expect(apiResult).toBe(expected);
      expect(webResult).toBe(expected);
      expect(apiResult).toBe(webResult);
    });
  }
});
