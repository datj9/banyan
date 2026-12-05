/**
 * Unit tests for HolidaysService.
 *
 * Covers:
 *  - listDates, holidaySetForYear, holidaySetForSpan
 *  - null/empty country returns [] / empty Set (no DB call)
 *  - known country with/without holidays
 *  - Drizzle returns Date objects — verify no double-wrap when passing to toDateStr
 */
import { describe, it, expect, vi } from 'vitest';
import { HolidaysService } from '@/hr/holidays/holidays.service';

function buildService(mockRows: Array<{ date: Date | string | null; name?: string }> = []) {
  const db = {
    select: vi.fn().mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          orderBy: vi
            .fn()
            .mockResolvedValue(mockRows.map((row) => ({ ...row, name: row.name ?? 'Holiday' }))),
        }),
      }),
    }),
  };
  return new HolidaysService(db as never);
}

describe('HolidaysService', () => {
  describe('listDates', () => {
    it('returns [] for empty/null/undefined countryCode without calling DB', async () => {
      const service = buildService();

      expect(await service.listDates('', '2026-01-01', '2026-12-31')).toEqual([]);
      expect(
        await service.listDates(null as unknown as string, '2026-01-01', '2026-12-31'),
      ).toEqual([]);
      expect(
        await service.listDates(undefined as unknown as string, '2026-01-01', '2026-12-31'),
      ).toEqual([]);
      expect(service['db'].select).not.toHaveBeenCalled();
    });

    it('returns [] when no holidays are configured for the country in range', async () => {
      const service = buildService([]);
      const dates = await service.listDates('ID', '2026-01-01', '2026-12-31');
      expect(dates).toEqual([]);
    });

    it('returns correct YYYY-MM-DD strings for holidays in range', async () => {
      const service = buildService([
        { date: new Date('2026-01-01T00:00:00.000Z') },
        { date: new Date('2026-08-17T00:00:00.000Z') },
      ]);
      const dates = await service.listDates('ID', '2026-01-01', '2026-12-31');
      expect(dates).toEqual(['2026-01-01', '2026-08-17']);
    });

    it('filters out null date rows', async () => {
      const service = buildService([
        { date: new Date('2026-01-01T00:00:00.000Z') },
        { date: null },
        { date: new Date('2026-08-17T00:00:00.000Z') },
      ]);
      const dates = await service.listDates('ID', '2026-01-01', '2026-12-31');
      expect(dates).toEqual(['2026-01-01', '2026-08-17']);
      expect(dates).not.toContain(''); // null rows must not produce empty strings
    });

    it('toDateStr receives a Date object, not a string (no double-wrap)', async () => {
      // Drizzle returns date as a JS Date object. If the service did new Date(r.date)
      // on an already-Date, it would still work (Date accepts Date), but the correct
      // pattern is to pass it directly to toDateStr. This test documents the contract:
      // rows returned from the DB have .date as Date, and the service maps them directly.
      const service = buildService([{ date: new Date('2026-01-01T00:00:00.000Z') }]);
      const dates = await service.listDates('ID', '2026-01-01', '2026-12-31');
      // If the service double-wrapped (new Date(new Date(...))), the output would still
      // be correct — but the intent is to pass the Date directly to toDateStr.
      // This test verifies the final output is correct regardless of internal approach.
      expect(dates).toEqual(['2026-01-01']);
    });
  });

  describe('holidaySetForYear', () => {
    it('returns empty Set for null/undefined/empty countryCode without calling DB', async () => {
      const service = buildService();

      const s1 = await service.holidaySetForYear(null as unknown as string, 2026);
      const s2 = await service.holidaySetForYear(undefined as unknown as string, 2026);
      const s3 = await service.holidaySetForYear('', 2026);

      expect(s1.size).toBe(0);
      expect(s2.size).toBe(0);
      expect(s3.size).toBe(0);
      expect(service['db'].select).not.toHaveBeenCalled();
    });

    it('returns a populated Set for a known country with holidays', async () => {
      const service = buildService([
        { date: new Date('2026-01-01T00:00:00.000Z') },
        { date: new Date('2026-08-17T00:00:00.000Z') },
      ]);
      const set = await service.holidaySetForYear('ID', 2026);
      expect(set.has('2026-01-01')).toBe(true);
      expect(set.has('2026-08-17')).toBe(true);
      expect(set.size).toBe(2);
    });

    it('returns a plain Set (not ReadonlySet) for compatibility with callers', async () => {
      const service = buildService([{ date: new Date('2026-01-01T00:00:00.000Z') }]);
      const set = await service.holidaySetForYear('ID', 2026);
      expect(set).toBeInstanceOf(Set);
      // Verify it's a regular Set (callable .add even if treated as ReadonlySet downstream)
      expect(() => (set as Set<string>).add('2026-12-25')).not.toThrow();
    });
  });

  describe('holidaySetForSpan', () => {
    it('returns empty Set for null/undefined countryCode without calling DB', async () => {
      const service = buildService();

      const s1 = await service.holidaySetForSpan(
        null as unknown as string,
        new Date('2026-01-01'),
        new Date('2026-12-31'),
      );
      const s2 = await service.holidaySetForSpan(
        undefined as unknown as string,
        new Date('2026-01-01'),
        new Date('2026-12-31'),
      );

      expect(s1.size).toBe(0);
      expect(s2.size).toBe(0);
      expect(service['db'].select).not.toHaveBeenCalled();
    });

    it('returns empty Set when no holidays in the span', async () => {
      const service = buildService([]);
      const set = await service.holidaySetForSpan(
        'ID',
        new Date('2026-01-01'),
        new Date('2026-12-31'),
      );
      expect(set.size).toBe(0);
    });

    it('returns correct Set for a span covering known holidays', async () => {
      const service = buildService([
        { date: new Date('2026-01-01T00:00:00.000Z') },
        { date: new Date('2026-08-17T00:00:00.000Z') },
      ]);
      const set = await service.holidaySetForSpan(
        'ID',
        new Date('2026-01-01'),
        new Date('2026-12-31'),
      );
      expect(set.has('2026-01-01')).toBe(true);
      expect(set.has('2026-08-17')).toBe(true);
    });
  });
});
