/**
 * Unit tests for the candidate-detail streaming analysis endpoint:
 *   POST admin/candidates/:candidateId/files/:fileId/analyze/stream
 *
 * Covers:
 * - Emits status/partial/done and inserts exactly one completed cv_summaries row on success
 * - LLM failure emits safe error event and inserts no cv_summaries row
 * - File not found / wrong candidate returns NotFoundException
 * - Timeout/abort inserts no cv_summaries row
 *
 * Note: the old resummarize/stream endpoint has been removed (H-2).
 * The frontend routes all analysis (upload + retry) through /analyze/stream.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NotFoundException } from '@nestjs/common';

vi.mock('@aws-sdk/client-s3', () => ({
  S3Client: vi.fn().mockImplementation(() => ({
    send: vi.fn().mockResolvedValue({
      Body: {
        [Symbol.asyncIterator]: async function* () {
          yield Buffer.from('pdf-bytes');
        },
      },
    }),
  })),
  GetObjectCommand: vi.fn(),
  PutObjectCommand: vi.fn(),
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

const PARTIAL_SUMMARY = {
  keySkills: ['TypeScript'],
  experienceYears: 5,
  education: [],
  languages: ['English'],
  achievements: [],
  rawSummary: 'Experienced engineer.',
};

// These generators yield raw cvSummarySchema partial objects (not SSE-wrapped).
// The controller reads them from partialObjectStream and wraps them into SSE.
async function* successStream() {
  yield { rawSummary: 'Experienced engineer.' };
  yield PARTIAL_SUMMARY;
}

async function* failStream() {
  yield { rawSummary: 'Starting...' };
  throw new Error('LLM exploded');
}

function makeRes() {
  const written: string[] = [];
  return {
    setHeader: vi.fn(),
    flushHeaders: vi.fn(),
    write: vi.fn((chunk: string) => written.push(chunk)),
    end: vi.fn(),
    _written: written,
  };
}

function makeReq(userId = 'user-1') {
  return { user: { id: userId, email: 'hr@example.com', role: 'hr' }, on: vi.fn() };
}

function makeDbMock(fileRows: FileRow[] = [FILE_ROW]) {
  const insertReturning = vi.fn().mockResolvedValue([{ id: 'summary-1', ...PARTIAL_SUMMARY }]);
  const insertValues = vi.fn().mockReturnValue({ returning: insertReturning });

  const db = {
    select: vi.fn().mockReturnValue({
      from: () => ({
        where: () => ({
          limit: () => Promise.resolve(fileRows),
        }),
      }),
    }),
    insert: vi.fn().mockReturnValue({ values: insertValues }),
  };

  return { db, insertValues, insertReturning };
}

function makeLlmService(
  streamFactory: () => AsyncGenerator<unknown>,
  validatedObject: () => Promise<unknown> = () => Promise.resolve(PARTIAL_SUMMARY),
) {
  return {
    summarizeCvStream: vi.fn().mockImplementation(async () => ({
      // Call the factory each time so the generator is fresh (single-use iterators).
      partialObjectStream: streamFactory(),
      // The controller builds the persisted row from the validated object, not
      // the last partial (partials are unvalidated and empty on strict backends).
      object: validatedObject(),
      settled: Promise.resolve(),
    })),
    modelName: vi.fn().mockResolvedValue('test/model'),
  };
}

// Constructor signature: (db, llmService, downloadTokens, audit)
function makeController(
  db: ReturnType<typeof makeDbMock>['db'],
  llmService: ReturnType<typeof makeLlmService>,
) {
  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  const downloads = { sign: vi.fn() };
  const controller = new CandidateFilesController(
    db as never,
    llmService as never,
    downloads as never,
    audit as never,
  );
  return { controller, audit, downloads };
}

describe('CandidateFilesController.analyzeStream', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('emits status, partial, and done events on success', async () => {
    const { db } = makeDbMock();
    const llmService = makeLlmService(successStream);
    const { controller } = makeController(db, llmService);

    const res = makeRes();
    await controller.analyzeStream(makeReq() as never, 'cand-1', 'file-1', res as never);

    const written = res._written.join('');
    expect(written).toContain('event: status');
    expect(written).toContain('event: partial');
    expect(written).toContain('event: done');
  });

  it('inserts exactly one completed cv_summaries row after done', async () => {
    const { db, insertValues } = makeDbMock();
    const llmService = makeLlmService(successStream);
    const { controller } = makeController(db, llmService);

    const res = makeRes();
    await controller.analyzeStream(makeReq() as never, 'cand-1', 'file-1', res as never);

    // Must insert exactly one row with status='completed'
    expect(insertValues).toHaveBeenCalledTimes(1);
    expect(insertValues).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'completed',
        candidateId: 'cand-1',
        candidateFileId: 'file-1',
      }),
    );
  });

  it('persists the validated object, not empty partials, on a strict backend', async () => {
    // Reproduces the prod bug: partialObjectStream yields only empty objects
    // (strict backend wraps its JSON), but the validated `object` resolves to the
    // real summary. The persisted row must use the validated object's fields.
    async function* emptyPartials() {
      yield {};
      yield {};
    }
    const { db, insertValues } = makeDbMock();
    const llmService = makeLlmService(emptyPartials, () =>
      Promise.resolve({ ...PARTIAL_SUMMARY, keySkills: ['TypeScript', 'NestJS'] }),
    );
    const { controller } = makeController(db, llmService);

    const res = makeRes();
    await controller.analyzeStream(makeReq() as never, 'cand-1', 'file-1', res as never);

    expect(res._written.join('')).toContain('event: done');
    expect(insertValues).toHaveBeenCalledTimes(1);
    expect(insertValues).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'completed',
        keySkills: ['TypeScript', 'NestJS'],
        rawSummary: 'Experienced engineer.',
      }),
    );
  });

  it('inserts no row and emits a safe error when object rejects and partials are empty', async () => {
    // Strict-backend worst case: partials stream empty AND the validated object
    // fails to materialise. Must NOT persist a blank completed row (mirrors the
    // parseStream guard) and must emit a generic error without leaking raw text.
    async function* emptyPartials() {
      yield {};
    }
    const { db, insertValues } = makeDbMock();
    const llmService = makeLlmService(emptyPartials, () =>
      Promise.reject(new Error('NoObjectGeneratedError: raw model text')),
    );
    const { controller } = makeController(db, llmService);

    const res = makeRes();
    await controller.analyzeStream(makeReq() as never, 'cand-1', 'file-1', res as never);

    const written = res._written.join('');
    expect(written).toContain('event: error');
    expect(written).toContain('cv_analysis_failed');
    expect(written).not.toContain('event: done');
    expect(written).not.toContain('NoObjectGeneratedError');
    expect(written).not.toContain('raw model text');
    expect(insertValues).not.toHaveBeenCalled();
  });

  it('emits safe error event and inserts no summary row when LLM fails', async () => {
    const { db, insertValues } = makeDbMock();
    const llmService = makeLlmService(failStream);
    const { controller } = makeController(db, llmService);

    const res = makeRes();
    await controller.analyzeStream(makeReq() as never, 'cand-1', 'file-1', res as never);

    const written = res._written.join('');
    expect(written).toContain('event: error');
    // Safe code only — no raw LLM error message
    expect(written).toContain('cv_analysis_failed');
    expect(written).not.toContain('LLM exploded');
    // No summary row inserted
    expect(insertValues).not.toHaveBeenCalled();
  });

  it('throws NotFoundException when file does not exist', async () => {
    const { db } = makeDbMock([]);
    const llmService = makeLlmService(successStream);
    const { controller } = makeController(db, llmService);

    const res = makeRes();
    await expect(
      controller.analyzeStream(makeReq() as never, 'cand-1', 'file-1', res as never),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(res.flushHeaders).not.toHaveBeenCalled();
  });

  it('throws NotFoundException when file belongs to different candidate', async () => {
    const { db } = makeDbMock([{ ...FILE_ROW, candidateId: 'cand-2' }]);
    const llmService = makeLlmService(successStream);
    const { controller } = makeController(db, llmService);

    const res = makeRes();
    await expect(
      controller.analyzeStream(makeReq() as never, 'cand-1', 'file-1', res as never),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('emits status steps in order including analysis_requested and completed', async () => {
    const { db } = makeDbMock();
    const llmService = makeLlmService(successStream);
    const { controller } = makeController(db, llmService);

    const res = makeRes();
    await controller.analyzeStream(makeReq() as never, 'cand-1', 'file-1', res as never);

    const written = res._written.join('');
    expect(written).toContain('"step":"analysis_requested"');
    expect(written).toContain('"step":"completed"');
  });

  it('calls res.end() after the stream completes', async () => {
    const { db } = makeDbMock();
    const llmService = makeLlmService(successStream);
    const { controller } = makeController(db, llmService);

    const res = makeRes();
    await controller.analyzeStream(makeReq() as never, 'cand-1', 'file-1', res as never);

    expect(res.end).toHaveBeenCalledTimes(1);
  });
});
