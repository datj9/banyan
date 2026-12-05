/**
 * Unit tests for CandidateFilesController.remove and analyzeStream.
 *
 * Strategy: inject mocked DB / S3 / LLM / audit dependencies and
 * exercise the handlers. The S3 path is mocked through @aws-sdk/client-s3.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { S3Client } from '@aws-sdk/client-s3';

vi.mock('@aws-sdk/client-s3', () => ({
  S3Client: vi.fn().mockImplementation(() => ({ send: vi.fn().mockResolvedValue(undefined) })),
  PutObjectCommand: vi.fn(),
  GetObjectCommand: vi.fn(),
  DeleteObjectCommand: vi.fn(),
}));

import { CandidateFilesController } from '@/admin/candidate-files.controller';

interface FileRow {
  id: string;
  candidateId: string;
  s3Bucket: string;
  s3Key: string;
  originalName: string;
  contentType: string;
  sizeBytes: number;
  kind: string;
}

const FILE_ROW: FileRow = {
  id: 'file-1',
  candidateId: 'cand-1',
  s3Bucket: 'bucket',
  s3Key: 'candidates/cand-1/file-1-cv.pdf',
  originalName: 'cv.pdf',
  contentType: 'application/pdf',
  sizeBytes: 1024,
  kind: 'cv',
};

function makeReq(userId = 'user-1') {
  return { user: { id: userId, email: 'hr@example.com', role: 'hr' } };
}

function makeDbMock(selectResult: FileRow[]) {
  const deleteWhere = vi.fn().mockResolvedValue(undefined);
  const eventValues = vi.fn().mockResolvedValue(undefined);

  const tx = {
    delete: vi.fn().mockReturnValue({ where: deleteWhere }),
    insert: vi.fn().mockReturnValue({ values: eventValues }),
  };

  const db = {
    select: vi.fn().mockReturnValue({
      from: () => ({
        where: () => ({
          limit: () => Promise.resolve(selectResult),
        }),
      }),
    }),
    transaction: vi.fn().mockImplementation(async (fn: (t: typeof tx) => Promise<void>) => {
      await fn(tx);
    }),
  };

  return { db, tx, deleteWhere, eventValues };
}

describe('CandidateFilesController.remove', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('deletes the file row and records an audit event', async () => {
    const { db, tx, deleteWhere, eventValues } = makeDbMock([FILE_ROW]);
    const controller = new CandidateFilesController(
      db as never,
      { add: vi.fn() } as never,
      { modelName: () => 'gpt-4o' } as never,
      { sign: vi.fn() } as never,
    );

    const result = await controller.remove(makeReq() as never, 'cand-1', 'file-1');

    expect(result).toEqual({ deleted: true });
    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(tx.delete).toHaveBeenCalledTimes(1);
    expect(deleteWhere).toHaveBeenCalledTimes(1);
    expect(eventValues).toHaveBeenCalledWith(
      expect.objectContaining({
        candidateId: 'cand-1',
        eventType: 'candidate_file_deleted',
        actorUserId: 'user-1',
        payload: expect.objectContaining({
          fileId: 'file-1',
          kind: 'cv',
          originalName: 'cv.pdf',
        }),
      }),
    );
  });

  it('throws NotFoundException when file does not exist', async () => {
    const { db } = makeDbMock([]);
    const controller = new CandidateFilesController(
      db as never,
      { add: vi.fn() } as never,
      { modelName: () => 'gpt-4o' } as never,
      { sign: vi.fn() } as never,
    );

    await expect(controller.remove(makeReq() as never, 'cand-1', 'missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it('throws NotFoundException when file belongs to a different candidate', async () => {
    const otherCandidatesFile = { ...FILE_ROW, candidateId: 'cand-2' };
    const { db } = makeDbMock([otherCandidatesFile]);
    const controller = new CandidateFilesController(
      db as never,
      { add: vi.fn() } as never,
      { modelName: () => 'gpt-4o' } as never,
      { sign: vi.fn() } as never,
    );

    await expect(controller.remove(makeReq() as never, 'cand-1', 'file-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it('still deletes the DB row if the S3 delete fails (best-effort)', async () => {
    (S3Client as unknown as ReturnType<typeof vi.fn>).mockImplementationOnce(() => ({
      send: vi.fn().mockRejectedValue(new Error('S3 unreachable')),
    }));

    const { db, deleteWhere, eventValues } = makeDbMock([FILE_ROW]);
    const controller = new CandidateFilesController(
      db as never,
      { add: vi.fn() } as never,
      { modelName: () => 'gpt-4o' } as never,
      { sign: vi.fn() } as never,
    );
    const loggerErrorSpy = vi
      .spyOn((controller as unknown as { logger: { error: () => void } }).logger, 'error')
      .mockImplementation(() => {});

    const result = await controller.remove(makeReq() as never, 'cand-1', 'file-1');

    expect(result).toEqual({ deleted: true });
    expect(deleteWhere).toHaveBeenCalledTimes(1);
    expect(eventValues).toHaveBeenCalledTimes(1);
    expect(loggerErrorSpy).toHaveBeenCalledWith(
      expect.stringContaining('candidate file s3 delete failed'),
      expect.any(String),
    );

    loggerErrorSpy.mockRestore();
  });
});

// ── analyzeStream: abort, heartbeat ───────────────────────────────────────────

function makeAnalyzeStreamRes() {
  const written: string[] = [];
  return {
    setHeader: vi.fn(),
    flushHeaders: vi.fn(),
    write: vi.fn((chunk: string) => written.push(chunk)),
    end: vi.fn(),
    _written: written,
  };
}

function makeAnalyzeStreamReq(userId = 'user-1') {
  const listeners: Record<string, (() => void)[]> = {};
  return {
    user: { id: userId, email: 'hr@example.com', role: 'hr' },
    on: vi.fn((event: string, handler: () => void) => {
      listeners[event] = listeners[event] ?? [];
      listeners[event].push(handler);
    }),
    _emit: (event: string) => {
      for (const handler of listeners[event] ?? []) handler();
    },
  };
}

/** Build an S3 mock that returns a fake file body as an async iterable. */
function makeS3WithBody(bodyChunks: Buffer[]) {
  async function* fakeBody() {
    for (const chunk of bodyChunks) yield chunk;
  }
  return {
    send: vi.fn().mockResolvedValue({ Body: fakeBody() }),
  };
}

function makeDbForAnalyzeStream(fileSelectResult: FileRow[]) {
  const insertReturning = vi.fn().mockResolvedValue([{ id: 'summary-1' }]);
  const insertValues = vi.fn().mockReturnValue({ returning: insertReturning });

  const db = {
    select: vi.fn().mockReturnValue({
      from: () => ({
        where: () => ({
          limit: () => Promise.resolve(fileSelectResult),
        }),
      }),
    }),
    insert: vi.fn().mockReturnValue({ values: insertValues }),
  };

  return { db, insertValues, insertReturning };
}

describe('CandidateFilesController.analyzeStream', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('inserts a cv_summaries row on successful stream completion', async () => {
    async function* fakePartials() {
      yield { keySkills: ['TypeScript'], rawSummary: 'Good engineer.' };
    }
    const settledPromise = Promise.resolve();

    const { db, insertValues } = makeDbForAnalyzeStream([FILE_ROW]);
    (S3Client as unknown as ReturnType<typeof vi.fn>).mockImplementationOnce(() =>
      makeS3WithBody([Buffer.from('pdf-bytes')]),
    );

    const llmService = {
      summarizeCvStream: vi.fn().mockResolvedValue({
        partialObjectStream: fakePartials(),
        object: Promise.resolve({ keySkills: ['TypeScript'], rawSummary: 'Good engineer.' }),
        settled: settledPromise,
      }),
      modelName: vi.fn().mockResolvedValue('test-model'),
    };
    const auditService = { record: vi.fn().mockResolvedValue(undefined) };

    const controller = new CandidateFilesController(
      db as never,
      llmService as never,
      {} as never,
      auditService as never,
    );

    const req = makeAnalyzeStreamReq();
    const res = makeAnalyzeStreamRes();

    await controller.analyzeStream(req as never, 'cand-1', 'file-1', res as never);

    expect(insertValues).toHaveBeenCalledTimes(1);
    const written = res._written.join('');
    expect(written).toContain('event: done');
    expect(written).toContain('"summaryId":"summary-1"');
  });

  it('does not insert a cv_summaries row when client disconnects before insert', async () => {
    // The stream yields partials but the client aborts mid-stream (req close).
    let resolveStream!: () => void;
    const streamPause = new Promise<void>((resolve) => {
      resolveStream = resolve;
    });

    async function* slowPartials() {
      yield { keySkills: ['Go'] };
      // Pause here — the client disconnects while waiting.
      await streamPause;
      yield { keySkills: ['Go', 'Rust'] };
    }

    const { db, insertValues } = makeDbForAnalyzeStream([FILE_ROW]);
    (S3Client as unknown as ReturnType<typeof vi.fn>).mockImplementationOnce(() =>
      makeS3WithBody([Buffer.from('pdf-bytes')]),
    );

    const llmService = {
      summarizeCvStream: vi.fn().mockResolvedValue({
        partialObjectStream: slowPartials(),
        object: Promise.resolve({ keySkills: ['Go', 'Rust'] }),
        settled: Promise.resolve(),
      }),
      modelName: vi.fn().mockResolvedValue('test-model'),
    };
    const auditService = { record: vi.fn().mockResolvedValue(undefined) };

    const controller = new CandidateFilesController(
      db as never,
      llmService as never,
      {} as never,
      auditService as never,
    );

    const req = makeAnalyzeStreamReq();
    const res = makeAnalyzeStreamRes();

    // Start the stream then emit client-close while it is paused.
    const streamDone = controller.analyzeStream(req as never, 'cand-1', 'file-1', res as never);
    // Allow the stream to reach the pause point.
    await Promise.resolve();
    await Promise.resolve();
    // Simulate client disconnect — this aborts the AbortController.
    req._emit('close');
    // Unblock the stream generator.
    resolveStream();
    await streamDone;

    // No row should have been inserted.
    expect(insertValues).not.toHaveBeenCalled();
    const written = res._written.join('');
    expect(written).toContain('event: error');
    expect(written).not.toContain('event: done');
  });

  it('emits heartbeat ping comments during a slow analysis stream', async () => {
    vi.useFakeTimers();

    async function* slowPartials() {
      yield { keySkills: ['Python'] };
      await new Promise<void>((resolve) => setTimeout(resolve, 25_000));
      yield { keySkills: ['Python', 'Django'] };
    }

    const { db } = makeDbForAnalyzeStream([FILE_ROW]);
    (S3Client as unknown as ReturnType<typeof vi.fn>).mockImplementationOnce(() =>
      makeS3WithBody([Buffer.from('pdf-bytes')]),
    );

    const llmService = {
      summarizeCvStream: vi.fn().mockResolvedValue({
        partialObjectStream: slowPartials(),
        object: Promise.resolve({ keySkills: ['Python', 'Django'] }),
        settled: Promise.resolve(),
      }),
      modelName: vi.fn().mockResolvedValue('test-model'),
    };
    const auditService = { record: vi.fn().mockResolvedValue(undefined) };

    const controller = new CandidateFilesController(
      db as never,
      llmService as never,
      {} as never,
      auditService as never,
    );

    const req = makeAnalyzeStreamReq();
    const res = makeAnalyzeStreamRes();

    const streamPromise = controller.analyzeStream(req as never, 'cand-1', 'file-1', res as never);
    await vi.advanceTimersByTimeAsync(25_000);
    await streamPromise;

    vi.useRealTimers();

    const written = res._written.join('');
    const pingCount = (written.match(/: ping/g) ?? []).length;
    expect(pingCount).toBeGreaterThanOrEqual(2);
  });
});
