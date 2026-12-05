import { describe, expect, it, vi } from 'vitest';
import { candidateEvents } from '@/db/schema';
import { appendCandidateEvent } from '@/recruitment/candidate-events';

describe('appendCandidateEvent', () => {
  it('writes a candidate event with normalized defaults', async () => {
    const values = vi.fn().mockResolvedValue(undefined);
    const insert = vi.fn().mockReturnValue({ values });

    await appendCandidateEvent(
      { insert },
      {
        candidateId: 'candidate-1',
        eventType: 'created',
        toStage: 'new',
        actorUserId: 'user-1',
      },
    );

    expect(insert).toHaveBeenCalledWith(candidateEvents);
    expect(values).toHaveBeenCalledWith({
      candidateId: 'candidate-1',
      eventType: 'created',
      fromStage: null,
      toStage: 'new',
      actorUserId: 'user-1',
      payload: {},
    });
  });

  it('preserves event payload and from stage', async () => {
    const values = vi.fn().mockResolvedValue(undefined);
    const insert = vi.fn().mockReturnValue({ values });

    await appendCandidateEvent(
      { insert },
      {
        candidateId: 'candidate-1',
        eventType: 'stage_changed',
        fromStage: 'new',
        toStage: 'interviewing',
        payload: { reason: 'HR review complete' },
      },
    );

    expect(values).toHaveBeenCalledWith({
      candidateId: 'candidate-1',
      eventType: 'stage_changed',
      fromStage: 'new',
      toStage: 'interviewing',
      actorUserId: null,
      payload: { reason: 'HR review complete' },
    });
  });
});
