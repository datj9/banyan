// Unit tests for candidate-lifecycle DTO validation + the
// ELIGIBLE_INTERVIEWER_ROLES allowlist. Controller integration is covered by
// candidate-lifecycle.integration.test.ts which boots Postgres.

import 'reflect-metadata';
import { describe, it, expect } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  MoveToInterviewingDto,
  ScheduleRoundDto,
  ELIGIBLE_INTERVIEWER_ROLES,
} from '@/admin/candidate-lifecycle.controller';

async function checkMove(input: Record<string, unknown>) {
  const dto = plainToInstance(MoveToInterviewingDto, input);
  return (await validate(dto)).map((e) => e.property);
}

async function checkSchedule(input: Record<string, unknown>) {
  const dto = plainToInstance(ScheduleRoundDto, input);
  return (await validate(dto)).map((e) => e.property);
}

describe('MoveToInterviewingDto', () => {
  const ok = '00000000-0000-4000-8000-000000000001';
  const ok2 = '00000000-0000-4000-8000-000000000002';

  it('accepts a single valid templateId', async () => {
    expect(await checkMove({ templateIds: [ok] })).toEqual([]);
  });

  it('accepts multiple valid templateIds', async () => {
    expect(await checkMove({ templateIds: [ok, ok2] })).toEqual([]);
  });

  it('rejects an empty array', async () => {
    expect(await checkMove({ templateIds: [] })).toContain('templateIds');
  });

  it('rejects a missing array', async () => {
    expect(await checkMove({})).toContain('templateIds');
  });

  it('rejects non-UUID entries', async () => {
    expect(await checkMove({ templateIds: ['not-a-uuid'] })).toContain('templateIds');
  });
});

describe('ScheduleRoundDto', () => {
  const interviewer = '00000000-0000-4000-8000-000000000010';

  it('accepts a minimal valid body', async () => {
    expect(
      await checkSchedule({
        scheduledAt: '2026-05-17T10:00:00Z',
        interviewType: 'phone',
        interviewerUserIds: [interviewer],
      }),
    ).toEqual([]);
  });

  it('accepts the full body', async () => {
    expect(
      await checkSchedule({
        scheduledAt: '2026-05-17T10:00:00Z',
        durationMinutes: 60,
        interviewType: 'video',
        location: 'Zoom',
        notes: 'Engineering panel',
        interviewerUserIds: [interviewer],
        sequencePosition: 1,
        force: true,
      }),
    ).toEqual([]);
  });

  it('rejects unknown interview type', async () => {
    expect(
      await checkSchedule({
        scheduledAt: '2026-05-17T10:00:00Z',
        interviewType: 'in_space',
        interviewerUserIds: [interviewer],
      }),
    ).toContain('interviewType');
  });

  it('rejects empty interviewer list', async () => {
    expect(
      await checkSchedule({
        scheduledAt: '2026-05-17T10:00:00Z',
        interviewType: 'phone',
        interviewerUserIds: [],
      }),
    ).toContain('interviewerUserIds');
  });

  it('rejects non-UUID interviewer ids', async () => {
    expect(
      await checkSchedule({
        scheduledAt: '2026-05-17T10:00:00Z',
        interviewType: 'phone',
        interviewerUserIds: ['nope'],
      }),
    ).toContain('interviewerUserIds');
  });

  it('rejects durationMinutes below 5', async () => {
    expect(
      await checkSchedule({
        scheduledAt: '2026-05-17T10:00:00Z',
        durationMinutes: 1,
        interviewType: 'phone',
        interviewerUserIds: [interviewer],
      }),
    ).toContain('durationMinutes');
  });
});

describe('ELIGIBLE_INTERVIEWER_ROLES', () => {
  it('admits interviewer, hr, manager, director, system_admin', () => {
    for (const role of ['interviewer', 'hr', 'manager', 'director', 'system_admin'] as const) {
      expect(ELIGIBLE_INTERVIEWER_ROLES.has(role)).toBe(true);
    }
  });

  it('rejects employee and finance roles', () => {
    expect(ELIGIBLE_INTERVIEWER_ROLES.has('employee')).toBe(false);
    expect(ELIGIBLE_INTERVIEWER_ROLES.has('finance')).toBe(false);
  });
});
