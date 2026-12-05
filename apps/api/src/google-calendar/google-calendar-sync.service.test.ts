/**
 * Unit tests for GoogleCalendarSyncService — onLeaveApproved.
 * Covers event summary format (includes employee name) and sendUpdates behavior.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { GoogleCalendarSyncService } from './google-calendar-sync.service';
import type { GoogleCalendarService } from './google-calendar.service';
import type { WorkflowService } from '@/workflow/workflow.service';
import type { LeaveAuditService } from '@/hr/leave-audit.service';
import type { ConfigService } from '@nestjs/config';

// ── fixtures ──────────────────────────────────────────────────────────────────

const makeLeave = (overrides: Record<string, unknown> = {}) => ({
  id: 'leave-1',
  employeeId: 'emp-1',
  leaveType: 'annual',
  startDate: new Date('2026-06-01'),
  endDate: new Date('2026-06-05'),
  dayPortion: 'full',
  sourceType: 'hr_portal',
  ...overrides,
});

const makeEmployee = (overrides: Record<string, unknown> = {}) => ({
  id: 'emp-1',
  email: 'john.doe@example.com',
  fullName: 'John Doe',
  ...overrides,
});

// ── db mock builder ───────────────────────────────────────────────────────────
// onLeaveApproved makes exactly one db.select chain (idempotency check → limit(1))
// and one db.insert chain (save mapping → onConflictDoNothing).
// fetchGuestsForEmployee is spied separately.

function makeDbMock(existingMapping: unknown = null) {
  const limitFn = vi.fn().mockResolvedValue(existingMapping ? [existingMapping] : []);
  const whereFn = vi.fn().mockReturnValue({ limit: limitFn });
  const fromFn = vi.fn().mockReturnValue({ where: whereFn });
  const selectFn = vi.fn().mockReturnValue({ from: fromFn });

  const onConflictDoNothingFn = vi.fn().mockResolvedValue(undefined);
  const insertValuesFn = vi.fn().mockReturnValue({ onConflictDoNothing: onConflictDoNothingFn });
  const insertFn = vi.fn().mockReturnValue({ values: insertValuesFn });

  return { select: selectFn, insert: insertFn };
}

// ── shared mocks ──────────────────────────────────────────────────────────────

const mockCalendar = {
  isConfigured: vi.fn().mockReturnValue(true),
  createAllDayEvent: vi.fn().mockResolvedValue('event-id-123'),
} as unknown as GoogleCalendarService;

const mockWorkflow = {} as unknown as WorkflowService;
const mockAudit = { record: vi.fn() } as unknown as LeaveAuditService;
const mockConfig = { get: vi.fn().mockReturnValue('Leave') } as unknown as ConfigService;

function makeService(guestRows: Array<{ email: string }> = [], existingMapping: unknown = null) {
  const db = makeDbMock(existingMapping);
  const svc = new GoogleCalendarSyncService(
    db as unknown as ConstructorParameters<typeof GoogleCalendarSyncService>[0],
    mockCalendar,
    mockWorkflow,
    mockAudit,
    mockConfig,
  );
  // Spy on private method to avoid complex db join chain mock
  vi.spyOn(
    svc as unknown as { fetchGuestsForEmployee: unknown },
    'fetchGuestsForEmployee',
  ).mockResolvedValue(guestRows.map((g) => ({ email: g.email })));
  return svc;
}

// ── tests ─────────────────────────────────────────────────────────────────────

describe('GoogleCalendarSyncService.onLeaveApproved', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (mockCalendar.isConfigured as ReturnType<typeof vi.fn>).mockReturnValue(true);
    (mockCalendar.createAllDayEvent as ReturnType<typeof vi.fn>).mockResolvedValue('event-id-123');
  });

  describe('event summary', () => {
    it('includes employee.fullName in the event summary', async () => {
      const svc = makeService([]);
      const employee = makeEmployee({ fullName: 'Jane Smith' });

      await svc.onLeaveApproved(
        makeLeave() as unknown as Parameters<typeof svc.onLeaveApproved>[0],
        employee as unknown as Parameters<typeof svc.onLeaveApproved>[1],
      );

      expect(mockCalendar.createAllDayEvent).toHaveBeenCalled();
      const [, summary] = (mockCalendar.createAllDayEvent as ReturnType<typeof vi.fn>).mock
        .calls[0] as [string, string, ...unknown[]];
      expect(summary).toContain('Jane Smith');
    });

    it('formats summary as "LeaveType Leave — Full Name"', async () => {
      const svc = makeService([]);
      const leave = makeLeave({ leaveType: 'annual' });
      const employee = makeEmployee({ fullName: 'John Doe' });

      await svc.onLeaveApproved(
        leave as unknown as Parameters<typeof svc.onLeaveApproved>[0],
        employee as unknown as Parameters<typeof svc.onLeaveApproved>[1],
      );

      const [, summary] = (mockCalendar.createAllDayEvent as ReturnType<typeof vi.fn>).mock
        .calls[0] as [string, string, ...unknown[]];
      expect(summary).toMatch(/Annual Leave/);
      expect(summary).toContain('John Doe');
    });
  });

  describe('sendUpdates parameter', () => {
    it('passes sendUpdates="all" when guests exist', async () => {
      const guests = [{ email: 'manager@example.com' }, { email: 'hr@example.com' }];
      const svc = makeService(guests);

      await svc.onLeaveApproved(
        makeLeave() as unknown as Parameters<typeof svc.onLeaveApproved>[0],
        makeEmployee() as unknown as Parameters<typeof svc.onLeaveApproved>[1],
      );

      expect(mockCalendar.createAllDayEvent).toHaveBeenCalled();
      const callArgs = (mockCalendar.createAllDayEvent as ReturnType<typeof vi.fn>).mock
        .calls[0] as unknown[];
      expect(callArgs[6]).toBe('all');
    });

    it('passes sendUpdates="none" when no guests', async () => {
      const svc = makeService([]);

      await svc.onLeaveApproved(
        makeLeave() as unknown as Parameters<typeof svc.onLeaveApproved>[0],
        makeEmployee() as unknown as Parameters<typeof svc.onLeaveApproved>[1],
      );

      const callArgs = (mockCalendar.createAllDayEvent as ReturnType<typeof vi.fn>).mock
        .calls[0] as unknown[];
      expect(callArgs[6]).toBe('none');
    });

    it('skips calendar create when sourceType is google_calendar', async () => {
      const svc = makeService([]);

      await svc.onLeaveApproved(
        makeLeave({ sourceType: 'google_calendar' }) as unknown as Parameters<
          typeof svc.onLeaveApproved
        >[0],
        makeEmployee() as unknown as Parameters<typeof svc.onLeaveApproved>[1],
      );

      expect(mockCalendar.createAllDayEvent).not.toHaveBeenCalled();
    });

    it('skips calendar create when sync mapping already exists (idempotency)', async () => {
      const svc = makeService([], { id: 'existing-mapping' });

      await svc.onLeaveApproved(
        makeLeave() as unknown as Parameters<typeof svc.onLeaveApproved>[0],
        makeEmployee() as unknown as Parameters<typeof svc.onLeaveApproved>[1],
      );

      expect(mockCalendar.createAllDayEvent).not.toHaveBeenCalled();
    });
  });
});
