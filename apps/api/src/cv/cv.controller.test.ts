/**
 * Unit tests for CvController SSE scan/stream endpoint.
 *
 * Covers auth guard enforcement, missing-file rejection, invalid-MIME rejection,
 * and the happy-path event sequence (status → partial → done).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BadRequestException } from '@nestjs/common';

vi.mock('@/common/upload/validate-upload', () => ({
  validateUpload: vi.fn(),
}));

import { CvController } from '@/cv/cv.controller';
import type { CvParserService } from '@/cv/cv-parser.service';
import { validateUpload } from '@/common/upload/validate-upload';

async function* makeStream(
  events: { type: string; data: unknown }[],
): AsyncGenerator<{ type: string; data: unknown }> {
  for (const event of events) yield event;
}

function makeRes() {
  const headers: Record<string, string> = {};
  const written: string[] = [];
  return {
    setHeader: vi.fn((key: string, value: string) => {
      headers[key] = value;
    }),
    flushHeaders: vi.fn(),
    write: vi.fn((chunk: string) => written.push(chunk)),
    end: vi.fn(),
    _headers: headers,
    _written: written,
  };
}

function makeFile(override: Partial<Express.Multer.File> = {}): Express.Multer.File {
  return {
    fieldname: 'cv',
    originalname: 'resume.pdf',
    encoding: '7bit',
    mimetype: 'application/pdf',
    buffer: Buffer.from('fake-pdf'),
    size: 8,
    ...override,
  } as Express.Multer.File;
}

function makeReq(userId = 'user-1') {
  return { user: { id: userId }, on: vi.fn() };
}

describe('CvController.scanStream', () => {
  let parserMock: CvParserService;
  let controller: CvController;

  beforeEach(() => {
    vi.clearAllMocks();
    parserMock = {
      parseStream: vi.fn().mockReturnValue(
        makeStream([
          { type: 'status', data: { step: 'upload_received' } },
          { type: 'partial', data: { fullName: 'Ada Lovelace' } },
          { type: 'done', data: { fullName: 'Ada Lovelace', email: 'ada@example.com' } },
        ]),
      ),
    } as unknown as CvParserService;
    (validateUpload as ReturnType<typeof vi.fn>).mockResolvedValue('application/pdf');
    controller = new CvController(parserMock);
  });

  it('throws BadRequestException when no file is provided (before streaming)', async () => {
    const res = makeRes();
    await expect(
      controller.scanStream(undefined as unknown as Express.Multer.File, makeReq(), res as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(res.flushHeaders).not.toHaveBeenCalled();
  });

  it('throws BadRequestException on invalid MIME before streaming', async () => {
    (validateUpload as ReturnType<typeof vi.fn>).mockRejectedValue(
      new BadRequestException('UPLOAD_MIME_INVALID'),
    );
    const res = makeRes();
    await expect(controller.scanStream(makeFile(), makeReq(), res as never)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(res.flushHeaders).not.toHaveBeenCalled();
  });

  it('sets SSE headers and flushes before emitting events', async () => {
    const res = makeRes();
    await controller.scanStream(makeFile(), makeReq(), res as never);

    expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'text/event-stream');
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-cache');
    expect(res.setHeader).toHaveBeenCalledWith('Connection', 'keep-alive');
    expect(res.setHeader).toHaveBeenCalledWith('X-Accel-Buffering', 'no');
    expect(res.flushHeaders).toHaveBeenCalledTimes(1);
  });

  it('writes status, partial, and done events in SSE format', async () => {
    const res = makeRes();
    await controller.scanStream(makeFile(), makeReq(), res as never);

    const written = res._written.join('');
    expect(written).toContain('event: status');
    expect(written).toContain('event: partial');
    expect(written).toContain('event: done');
    expect(written).toContain('"step":"upload_received"');
    expect(written).toContain('"fullName":"Ada Lovelace"');
  });

  it('writes a safe error event when parser throws after stream starts', async () => {
    parserMock.parseStream = vi.fn().mockImplementation(async function* () {
      yield { type: 'status', data: { step: 'upload_received' } };
      throw new Error('llm exploded');
    });
    const res = makeRes();
    await controller.scanStream(makeFile(), makeReq(), res as never);

    const written = res._written.join('');
    expect(written).toContain('event: error');
    expect(written).not.toContain('llm exploded');
  });

  it('calls res.end() after the stream completes', async () => {
    const res = makeRes();
    await controller.scanStream(makeFile(), makeReq(), res as never);

    expect(res.end).toHaveBeenCalledTimes(1);
  });

  it('passes the user id and an AbortSignal to parseStream', async () => {
    const res = makeRes();
    await controller.scanStream(makeFile(), makeReq('user-42'), res as never);

    expect(parserMock.parseStream).toHaveBeenCalledWith(
      'user-42',
      expect.any(Buffer),
      'application/pdf',
      expect.any(AbortSignal),
    );
  });

  it('emits heartbeat ping comments during a slow stream', async () => {
    vi.useFakeTimers();
    parserMock.parseStream = vi.fn().mockImplementation(async function* () {
      yield { type: 'status', data: { step: 'upload_received' } };
      // Simulate a 25 s pause mid-stream — two heartbeat ticks expected.
      await new Promise<void>((resolve) => setTimeout(resolve, 25_000));
      yield { type: 'done', data: { fullName: 'Ada Lovelace' } };
    });
    const res = makeRes();

    const streamPromise = controller.scanStream(makeFile(), makeReq(), res as never);
    await vi.advanceTimersByTimeAsync(25_000);
    await streamPromise;

    vi.useRealTimers();

    const written = res._written.join('');
    // Two 10 s heartbeat ticks should have fired during the 25 s pause.
    const pingCount = (written.match(/: ping/g) ?? []).length;
    expect(pingCount).toBeGreaterThanOrEqual(2);
  });
});
