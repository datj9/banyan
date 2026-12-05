import { describe, expect, it, vi } from 'vitest';
import { ensureEmployee } from '@/hr/employee-context';

interface MockDbOptions {
  selectRows: unknown[][];
  insertRows?: unknown[];
  insertError?: unknown;
}

function createMockDb({ selectRows, insertRows = [], insertError }: MockDbOptions) {
  const calls = {
    select: 0,
    insert: 0,
    values: [] as unknown[],
  };

  const db = {
    select: vi.fn(() => {
      const rows = selectRows[calls.select] ?? [];
      calls.select += 1;
      return {
        from: vi.fn(() => ({
          where: vi.fn(() => ({
            limit: vi.fn(async () => rows),
          })),
        })),
      };
    }),
    insert: vi.fn(() => {
      calls.insert += 1;
      return {
        values: vi.fn((value: unknown) => {
          calls.values.push(value);
          return {
            returning: vi.fn(async () => {
              if (insertError) throw insertError;
              return insertRows;
            }),
          };
        }),
      };
    }),
  };

  return { db, calls };
}

describe('ensureEmployee', () => {
  it('returns existing row without insert', async () => {
    const existing = { id: 'emp_1', email: 'ada@example.com' };
    const { db, calls } = createMockDb({ selectRows: [[existing]] });

    await expect(ensureEmployee(db as never, 'ada@example.com')).resolves.toBe(existing);

    expect(calls.select).toBe(1);
    expect(calls.insert).toBe(0);
    expect(db.insert).not.toHaveBeenCalled();
  });

  it('inserts defaults when employee is missing', async () => {
    const created = { id: 'emp_2', email: 'grace@example.com' };
    const { db, calls } = createMockDb({ selectRows: [[]], insertRows: [created] });

    await expect(ensureEmployee(db as never, 'grace@example.com')).resolves.toBe(created);

    expect(calls.insert).toBe(1);
    expect(calls.values).toHaveLength(1);
    expect(calls.values[0]).toMatchObject({
      email: 'grace@example.com',
      fullName: 'grace',
      jobGrade: 'associate',
      employmentStatus: 'permanent',
      countryCode: 'ID',
      salaryCurrency: 'IDR',
    });
    expect((calls.values[0] as { employeeCode: string }).employeeCode).toMatch(/^RKS-/);
    expect((calls.values[0] as { joinDate: unknown }).joinDate).toBeInstanceOf(Date);
  });

  it('throws on empty email', async () => {
    const { db } = createMockDb({ selectRows: [] });

    await expect(ensureEmployee(db as never, '')).rejects.toThrow('email required');

    expect(db.select).not.toHaveBeenCalled();
    expect(db.insert).not.toHaveBeenCalled();
  });

  it('on insert error, re-selects and returns row', async () => {
    const retry = { id: 'emp_3', email: 'linus@example.com' };
    const { db, calls } = createMockDb({
      selectRows: [[], [retry]],
      insertError: new Error('duplicate'),
    });

    await expect(ensureEmployee(db as never, 'linus@example.com')).resolves.toBe(retry);

    expect(calls.select).toBe(2);
    expect(calls.insert).toBe(1);
  });
});
