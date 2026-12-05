import { candidateEvents } from '@/db/schema';

type CandidateStage = typeof candidateEvents.$inferInsert.fromStage;

export interface CandidateEventPayload {
  candidateId: string;
  eventType: string;
  fromStage?: CandidateStage;
  toStage?: CandidateStage;
  actorUserId?: string | null;
  payload?: Record<string, unknown>;
}

interface CandidateEventWriter {
  insert: (table: typeof candidateEvents) => {
    values: (value: typeof candidateEvents.$inferInsert) => PromiseLike<unknown>;
  };
}

export async function appendCandidateEvent(
  writer: CandidateEventWriter,
  payload: CandidateEventPayload,
): Promise<void> {
  await writer.insert(candidateEvents).values({
    candidateId: payload.candidateId,
    eventType: payload.eventType,
    fromStage: payload.fromStage ?? null,
    toStage: payload.toStage ?? null,
    actorUserId: payload.actorUserId ?? null,
    payload: payload.payload ?? {},
  });
}
