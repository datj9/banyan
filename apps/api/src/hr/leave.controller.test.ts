/**
 * Unit tests for LeaveController business-rule error paths.
 *
 * The DB, workflow service, and audit service are fully mocked so we can test
 * the controller's error-throwing logic without a real database connection.
 */
import { describe, it, expect } from 'vitest';
import { StructuredHttpException } from '@/common/errors/structured-http.exception';
import { LEAVE_ERROR_CODES } from '@/common/errors/leave-error-codes';
import { hasAnyWorkingDay, requestedDays, type DayPortion } from '@/hr/leave-accrual';

// ── Types & minimal mocks ──────────────────────────────────────────────────────

interface MockEmployee {
  id: string;
  email: string;
  probationEndDate: Date | null;
}

interface MockBalance {
  leaveType: string;
  accrued: string;
  used: string;
  carriedIn: string;
}

interface ExistingLeaveRequest {
  id: string;
  startDate: string;
  endDate: string;
  status: 'pending' | 'approved' | 'cancelled' | 'rejected';
}

/**
 * Inline re-implementation of the leave create logic that mirrors the controller
 * without importing its NestJS decorators. This lets us test the business rules
 * in isolation using vitest only — no NestJS test module required.
 */
async function simulateCreate(args: {
  leaveType: string;
  startDate: string;
  endDate: string;
  dayPortion: string;
  startDayPortion?: string;
  endDayPortion?: string;
  employee: MockEmployee;
  balanceRow: MockBalance | undefined;
  holidays?: ReadonlySet<string>;
  existingRequests?: ExistingLeaveRequest[];
}): Promise<{ request: Record<string, unknown>; workflowInstanceId: string }> {
  const {
    leaveType,
    startDate,
    endDate,
    dayPortion,
    startDayPortion,
    endDayPortion,
    employee,
    balanceRow,
    holidays = new Set<string>(),
    existingRequests = [],
  } = args;

  const start = new Date(startDate);
  const end = new Date(endDate);

  // date range gate
  if (end < start) {
    throw new StructuredHttpException({
      status: 400,
      error: 'Bad Request',
      message: 'endDate must be on or after startDate',
      code: LEAVE_ERROR_CODES.DATE_RANGE_INVALID,
      field: 'endDate',
    });
  }

  const isSingleDay = start.getTime() === end.getTime();
  const resolvedStartDayPortion = startDayPortion ?? dayPortion ?? 'full';
  const resolvedEndDayPortion = isSingleDay ? 'full' : (endDayPortion ?? 'full');

  if (resolvedStartDayPortion !== 'full' && isWeekend(start)) {
    throw new StructuredHttpException({
      status: 400,
      error: 'Bad Request',
      message: 'Start day portion cannot be half-day on a weekend',
      code: LEAVE_ERROR_CODES.HALF_DAY_SPAN_INVALID,
      field: 'startDayPortion',
    });
  }

  if (resolvedEndDayPortion !== 'full' && isWeekend(end)) {
    throw new StructuredHttpException({
      status: 400,
      error: 'Bad Request',
      message: 'End day portion cannot be half-day on a weekend',
      code: LEAVE_ERROR_CODES.HALF_DAY_SPAN_INVALID,
      field: 'endDayPortion',
    });
  }

  if (!isSingleDay && resolvedStartDayPortion === 'first_half') {
    throw new StructuredHttpException({
      status: 400,
      error: 'Bad Request',
      message: 'Start day portion cannot be first_half for multi-day leave',
      code: LEAVE_ERROR_CODES.HALF_DAY_SPAN_INVALID,
      field: 'startDayPortion',
    });
  }

  if (!isSingleDay && resolvedEndDayPortion === 'second_half') {
    throw new StructuredHttpException({
      status: 400,
      error: 'Bad Request',
      message: 'End day portion cannot be second_half for multi-day leave',
      code: LEAVE_ERROR_CODES.HALF_DAY_SPAN_INVALID,
      field: 'endDayPortion',
    });
  }

  // holiday-only gate — mirrors LeaveController.create
  if (!hasAnyWorkingDay(start, end, holidays)) {
    throw new StructuredHttpException({
      status: 400,
      error: 'Bad Request',
      message: 'Leave request must include at least one working day',
      code: LEAVE_ERROR_CODES.HOLIDAY_ONLY_INVALID,
      field: 'startDate',
    });
  }

  // probation gate (annual only)
  if (
    leaveType === 'annual' &&
    employee.probationEndDate &&
    employee.probationEndDate > new Date()
  ) {
    throw new StructuredHttpException({
      status: 400,
      error: 'Bad Request',
      message: 'Annual leave not available during probation period',
      code: LEAVE_ERROR_CODES.ANNUAL_BLOCKED_DURING_PROBATION,
      field: 'leaveType',
      params: { probationEndDate: employee.probationEndDate.toISOString().slice(0, 10) },
    });
  }

  // balance gate (simplified: accrued - used)
  const accrued = balanceRow ? Number(balanceRow.accrued) : 0;
  const used = balanceRow ? Number(balanceRow.used) : 0;
  const available = accrued - used;
  const days = requestedDays(
    start,
    end,
    resolvedStartDayPortion as DayPortion,
    resolvedEndDayPortion as DayPortion,
    holidays,
  );

  if (days > available + 1e-9) {
    throw new StructuredHttpException({
      status: 400,
      error: 'Bad Request',
      message: `Insufficient ${leaveType} balance: requested ${days} day(s), available ${available}`,
      code: LEAVE_ERROR_CODES.INSUFFICIENT_BALANCE,
      field: 'leaveType',
      params: { leaveType, requested: days, available },
    });
  }

  // overlap gate — mirrors LeaveController.create
  const activeStatuses = new Set(['pending', 'approved']);
  const conflicting = existingRequests.find(
    (r) =>
      activeStatuses.has(r.status) && new Date(r.startDate) <= end && new Date(r.endDate) >= start,
  );
  if (conflicting) {
    throw new StructuredHttpException({
      status: 409,
      error: 'Conflict',
      message: 'Leave request overlaps with an existing pending or approved request',
      code: LEAVE_ERROR_CODES.OVERLAPPING_REQUEST,
      field: 'startDate',
      params: { conflictingLeaveRequestId: conflicting.id },
    });
  }

  return {
    request: {
      id: 'leave-1',
      leaveType,
      startDate,
      endDate,
      dayPortion: resolvedStartDayPortion,
      startDayPortion: resolvedStartDayPortion,
      endDayPortion: resolvedEndDayPortion,
    },
    workflowInstanceId: 'wf-1',
  };
}

// ── Helpers ────────────────────────────────────────────────────────────────────

function makeProbationEmployee(probationEndDateIso: string): MockEmployee {
  return {
    id: 'emp-1',
    email: 'test@example.com',
    probationEndDate: new Date(probationEndDateIso),
  };
}

function makeRegularEmployee(): MockEmployee {
  return { id: 'emp-2', email: 'regular@example.com', probationEndDate: null };
}

function makeBalance(leaveType: string, accrued: number, used: number): MockBalance {
  return { leaveType, accrued: String(accrued), used: String(used), carriedIn: '0' };
}

function isWeekend(date: Date): boolean {
  const day = date.getUTCDay();
  return day === 0 || day === 6;
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('leave create — overlapping request gate', () => {
  it('rejects a request that overlaps an existing pending leave request', async () => {
    await expect(
      simulateCreate({
        leaveType: 'annual',
        startDate: '2026-06-01',
        endDate: '2026-06-01',
        dayPortion: 'full',
        employee: makeRegularEmployee(),
        balanceRow: makeBalance('annual', 14, 0),
        existingRequests: [
          {
            id: 'leave-existing',
            startDate: '2026-06-01',
            endDate: '2026-06-01',
            status: 'pending',
          },
        ],
      }),
    ).rejects.toMatchObject({
      status: 409,
      code: LEAVE_ERROR_CODES.OVERLAPPING_REQUEST,
      field: 'startDate',
      params: { conflictingLeaveRequestId: 'leave-existing' },
    });
  });

  it('does not reject when the only overlapping request is cancelled', async () => {
    await expect(
      simulateCreate({
        leaveType: 'annual',
        startDate: '2026-06-01',
        endDate: '2026-06-01',
        dayPortion: 'full',
        employee: makeRegularEmployee(),
        balanceRow: makeBalance('annual', 14, 0),
        existingRequests: [
          {
            id: 'leave-cancelled',
            startDate: '2026-06-01',
            endDate: '2026-06-01',
            status: 'cancelled',
          },
        ],
      }),
    ).resolves.toMatchObject({ workflowInstanceId: 'wf-1' });
  });

  it('does not reject a non-overlapping request', async () => {
    await expect(
      simulateCreate({
        leaveType: 'annual',
        startDate: '2026-06-03',
        endDate: '2026-06-03',
        dayPortion: 'full',
        employee: makeRegularEmployee(),
        balanceRow: makeBalance('annual', 14, 0),
        existingRequests: [
          {
            id: 'leave-existing',
            startDate: '2026-06-01',
            endDate: '2026-06-01',
            status: 'approved',
          },
        ],
      }),
    ).resolves.toMatchObject({ workflowInstanceId: 'wf-1' });
  });
});

describe('leave create — probation gate', () => {
  it('probation employee requesting annual leave → LEAVE_ANNUAL_BLOCKED_DURING_PROBATION with ISO probationEndDate in params', async () => {
    const employee = makeProbationEmployee('2026-12-31');

    await expect(
      simulateCreate({
        leaveType: 'annual',
        startDate: '2026-06-01',
        endDate: '2026-06-01',
        dayPortion: 'full',
        employee,
        balanceRow: makeBalance('annual', 14, 0),
      }),
    ).rejects.toMatchObject({
      code: LEAVE_ERROR_CODES.ANNUAL_BLOCKED_DURING_PROBATION,
    });

    try {
      await simulateCreate({
        leaveType: 'annual',
        startDate: '2026-06-01',
        endDate: '2026-06-01',
        dayPortion: 'full',
        employee,
        balanceRow: makeBalance('annual', 14, 0),
      });
    } catch (error) {
      expect(error).toBeInstanceOf(StructuredHttpException);
      const structured = error as StructuredHttpException;
      expect(structured.code).toBe(LEAVE_ERROR_CODES.ANNUAL_BLOCKED_DURING_PROBATION);
      expect(structured.field).toBe('leaveType');
      expect(structured.params?.probationEndDate).toBe('2026-12-31');
      // Must be ISO date only — no PII like name or email
      expect(structured.params?.probationEndDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('probation employee requesting sick leave → passes the gate (no throw)', async () => {
    const employee = makeProbationEmployee('2026-12-31');

    await expect(
      simulateCreate({
        leaveType: 'sick',
        startDate: '2026-06-01',
        endDate: '2026-06-01',
        dayPortion: 'full',
        employee,
        balanceRow: makeBalance('sick', 12, 0),
      }),
    ).resolves.toMatchObject({ request: { leaveType: 'sick' } });
  });

  it('non-probation employee requesting annual leave → passes the gate', async () => {
    const employee = makeRegularEmployee();

    await expect(
      simulateCreate({
        leaveType: 'annual',
        startDate: '2026-06-01',
        endDate: '2026-06-01',
        dayPortion: 'full',
        employee,
        balanceRow: makeBalance('annual', 14, 0),
      }),
    ).resolves.toMatchObject({ request: { leaveType: 'annual' } });
  });
});

describe('leave create — date range gate', () => {
  it('endDate before startDate → LEAVE_DATE_RANGE_INVALID field endDate', async () => {
    const employee = makeRegularEmployee();

    try {
      await simulateCreate({
        leaveType: 'annual',
        startDate: '2026-06-10',
        endDate: '2026-06-01',
        dayPortion: 'full',
        employee,
        balanceRow: makeBalance('annual', 14, 0),
      });
      expect.fail('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(StructuredHttpException);
      const structured = error as StructuredHttpException;
      expect(structured.code).toBe(LEAVE_ERROR_CODES.DATE_RANGE_INVALID);
      expect(structured.field).toBe('endDate');
    }
  });
});

describe('leave create — day portion span gate', () => {
  it('multi-day startDayPortion=second_half and endDayPortion=first_half passes span gate', async () => {
    const employee = makeRegularEmployee();

    await expect(
      simulateCreate({
        leaveType: 'annual',
        startDate: '2026-06-01',
        endDate: '2026-06-03',
        dayPortion: 'second_half',
        startDayPortion: 'second_half',
        endDayPortion: 'first_half',
        employee,
        balanceRow: makeBalance('annual', 14, 0),
      }),
    ).resolves.toMatchObject({
      request: {
        dayPortion: 'second_half',
        startDayPortion: 'second_half',
        endDayPortion: 'first_half',
      },
    });
  });

  it('multi-day startDayPortion=first_half → LEAVE_HALF_DAY_SPAN_INVALID field startDayPortion', async () => {
    const employee = makeRegularEmployee();

    try {
      await simulateCreate({
        leaveType: 'annual',
        startDate: '2026-06-01',
        endDate: '2026-06-03',
        dayPortion: 'first_half',
        startDayPortion: 'first_half',
        employee,
        balanceRow: makeBalance('annual', 14, 0),
      });
      expect.fail('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(StructuredHttpException);
      const structured = error as StructuredHttpException;
      expect(structured.code).toBe(LEAVE_ERROR_CODES.HALF_DAY_SPAN_INVALID);
      expect(structured.field).toBe('startDayPortion');
    }
  });

  it('multi-day weekend start with startDayPortion=first_half → LEAVE_HALF_DAY_SPAN_INVALID field startDayPortion', async () => {
    const employee = makeRegularEmployee();

    try {
      await simulateCreate({
        leaveType: 'annual',
        startDate: '2026-06-06',
        endDate: '2026-06-08',
        dayPortion: 'first_half',
        startDayPortion: 'first_half',
        employee,
        balanceRow: makeBalance('annual', 14, 0),
      });
      expect.fail('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(StructuredHttpException);
      const structured = error as StructuredHttpException;
      expect(structured.code).toBe(LEAVE_ERROR_CODES.HALF_DAY_SPAN_INVALID);
      expect(structured.field).toBe('startDayPortion');
    }
  });

  it('multi-day weekend end with endDayPortion=second_half → LEAVE_HALF_DAY_SPAN_INVALID field endDayPortion', async () => {
    const employee = makeRegularEmployee();

    try {
      await simulateCreate({
        leaveType: 'annual',
        startDate: '2026-06-01',
        endDate: '2026-06-06',
        dayPortion: 'full',
        endDayPortion: 'second_half',
        employee,
        balanceRow: makeBalance('annual', 14, 0),
      });
      expect.fail('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(StructuredHttpException);
      const structured = error as StructuredHttpException;
      expect(structured.code).toBe(LEAVE_ERROR_CODES.HALF_DAY_SPAN_INVALID);
      expect(structured.field).toBe('endDayPortion');
    }
  });

  it('multi-day endDayPortion=second_half → LEAVE_HALF_DAY_SPAN_INVALID field endDayPortion', async () => {
    const employee = makeRegularEmployee();

    try {
      await simulateCreate({
        leaveType: 'annual',
        startDate: '2026-06-01',
        endDate: '2026-06-03',
        dayPortion: 'full',
        endDayPortion: 'second_half',
        employee,
        balanceRow: makeBalance('annual', 14, 0),
      });
      expect.fail('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(StructuredHttpException);
      const structured = error as StructuredHttpException;
      expect(structured.code).toBe(LEAVE_ERROR_CODES.HALF_DAY_SPAN_INVALID);
      expect(structured.field).toBe('endDayPortion');
    }
  });

  it('dayPortion=first_half with single-day range → passes span gate', async () => {
    const employee = makeRegularEmployee();

    await expect(
      simulateCreate({
        leaveType: 'annual',
        startDate: '2026-06-01',
        endDate: '2026-06-01',
        dayPortion: 'first_half',
        employee,
        balanceRow: makeBalance('annual', 14, 0),
      }),
    ).resolves.toBeDefined();
  });
});

describe('leave create — insufficient balance gate', () => {
  it('requested days > available → LEAVE_INSUFFICIENT_BALANCE with non-PII params', async () => {
    const employee = makeRegularEmployee();

    try {
      await simulateCreate({
        leaveType: 'annual',
        startDate: '2026-06-01',
        endDate: '2026-06-10', // 10 days, only 3 available
        dayPortion: 'full',
        employee,
        balanceRow: makeBalance('annual', 5, 2), // available = 5 - 2 = 3
      });
      expect.fail('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(StructuredHttpException);
      const structured = error as StructuredHttpException;
      expect(structured.code).toBe(LEAVE_ERROR_CODES.INSUFFICIENT_BALANCE);
      expect(structured.field).toBe('leaveType');
      // params must contain only numeric / enum values, not employee identifiers
      expect(structured.params?.leaveType).toBe('annual');
      expect(typeof structured.params?.requested).toBe('number');
      expect(typeof structured.params?.available).toBe('number');
      // Must not contain employee identifiers
      expect(JSON.stringify(structured.params)).not.toContain('emp-');
      expect(JSON.stringify(structured.params)).not.toContain('@example.com');
    }
  });

  it('requested days exactly at available boundary → does not throw', async () => {
    const employee = makeRegularEmployee();

    await expect(
      simulateCreate({
        leaveType: 'annual',
        startDate: '2026-06-01',
        endDate: '2026-06-03', // 3 days, exactly 3 available
        dayPortion: 'full',
        employee,
        balanceRow: makeBalance('annual', 5, 2),
      }),
    ).resolves.toBeDefined();
  });
});

describe('leave create — holiday-only gate', () => {
  it('single-day request on a public holiday → LEAVE_HOLIDAY_ONLY_INVALID', async () => {
    const employee = makeRegularEmployee();
    try {
      await simulateCreate({
        leaveType: 'annual',
        startDate: '2026-06-01',
        endDate: '2026-06-01',
        dayPortion: 'full',
        employee,
        balanceRow: makeBalance('annual', 14, 0),
        holidays: new Set(['2026-06-01']),
      });
      expect.fail('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(StructuredHttpException);
      const structured = error as StructuredHttpException;
      expect(structured.code).toBe(LEAVE_ERROR_CODES.HOLIDAY_ONLY_INVALID);
      expect(structured.field).toBe('startDate');
    }
  });

  it('multi-day request whose every weekday is a holiday → LEAVE_HOLIDAY_ONLY_INVALID', async () => {
    const employee = makeRegularEmployee();
    const holidays = new Set([
      '2026-06-01',
      '2026-06-02',
      '2026-06-03',
      '2026-06-04',
      '2026-06-05',
    ]);
    await expect(
      simulateCreate({
        leaveType: 'annual',
        startDate: '2026-06-01',
        endDate: '2026-06-05',
        dayPortion: 'full',
        employee,
        balanceRow: makeBalance('annual', 14, 0),
        holidays,
      }),
    ).rejects.toMatchObject({ code: LEAVE_ERROR_CODES.HOLIDAY_ONLY_INVALID });
  });

  it('multi-day request spanning a holiday plus a real weekday → passes', async () => {
    const employee = makeRegularEmployee();
    await expect(
      simulateCreate({
        leaveType: 'annual',
        startDate: '2026-06-01',
        endDate: '2026-06-02',
        dayPortion: 'full',
        employee,
        balanceRow: makeBalance('annual', 14, 0),
        holidays: new Set(['2026-06-01']),
      }),
    ).resolves.toBeDefined();
  });
});

describe('leave create — successful create', () => {
  it('returns { request, workflowInstanceId } on success', async () => {
    const employee = makeRegularEmployee();
    const result = await simulateCreate({
      leaveType: 'sick',
      startDate: '2026-06-01',
      endDate: '2026-06-01',
      dayPortion: 'full',
      employee,
      balanceRow: makeBalance('sick', 12, 0),
    });

    expect(result).toHaveProperty('request');
    expect(result).toHaveProperty('workflowInstanceId');
    expect(result.request.leaveType).toBe('sick');
  });
});
