import { describe, it, expect } from 'vitest';
import { parseSseStream } from './sse';

function buildResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  let chunkIndex = 0;
  const readable = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (chunkIndex >= chunks.length) {
        controller.close();
        return;
      }
      controller.enqueue(encoder.encode(chunks[chunkIndex]));
      chunkIndex += 1;
    },
  });
  return new Response(readable, { status: 200 });
}

async function collectEvents(response: Response) {
  const events: Array<{ event: string; data: string }> = [];
  for await (const sseEvent of parseSseStream(response)) {
    events.push(sseEvent);
  }
  return events;
}

describe('parseSseStream', () => {
  it('parses a single complete SSE frame', async () => {
    const response = buildResponse(['event: status\ndata: {"step":"upload_received"}\n\n']);
    const events = await collectEvents(response);
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({ event: 'status', data: '{"step":"upload_received"}' });
  });

  it('parses multiple frames in a single chunk', async () => {
    const response = buildResponse([
      'event: status\ndata: {"step":"validating_file"}\n\nevent: partial\ndata: {"fullName":"Alice"}\n\n',
    ]);
    const events = await collectEvents(response);
    expect(events).toHaveLength(2);
    expect(events[0]).toEqual({ event: 'status', data: '{"step":"validating_file"}' });
    expect(events[1]).toEqual({ event: 'partial', data: '{"fullName":"Alice"}' });
  });

  it('handles a frame split across two network chunks', async () => {
    const response = buildResponse(['event: done\ndata: {"full', 'Name":"Bob"}\n\n']);
    const events = await collectEvents(response);
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({ event: 'done', data: '{"fullName":"Bob"}' });
  });

  it('handles the frame boundary split across chunks', async () => {
    const response = buildResponse([
      'event: status\ndata: {"step":"extracting_text"}\n',
      '\nevent: status\ndata: {"step":"analyzing_profile"}\n\n',
    ]);
    const events = await collectEvents(response);
    expect(events).toHaveLength(2);
    expect(events[0].data).toBe('{"step":"extracting_text"}');
    expect(events[1].data).toBe('{"step":"analyzing_profile"}');
  });

  it('ignores heartbeat comment lines', async () => {
    const response = buildResponse([
      ': ping\n\nevent: status\ndata: {"step":"analyzing_profile"}\n\n',
    ]);
    const events = await collectEvents(response);
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({ event: 'status', data: '{"step":"analyzing_profile"}' });
  });

  it('ignores heartbeat comment interleaved inside a frame', async () => {
    const response = buildResponse(['event: partial\n: ping\ndata: {"email":"a@b.com"}\n\n']);
    const events = await collectEvents(response);
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({ event: 'partial', data: '{"email":"a@b.com"}' });
  });

  it('uses "message" as default event type when no event line is present', async () => {
    const response = buildResponse(['data: {"step":"completed"}\n\n']);
    const events = await collectEvents(response);
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({ event: 'message', data: '{"step":"completed"}' });
  });

  it('skips frames with no data field', async () => {
    const response = buildResponse([
      'event: ping\n\nevent: status\ndata: {"step":"completed"}\n\n',
    ]);
    const events = await collectEvents(response);
    expect(events).toHaveLength(1);
    expect(events[0].event).toBe('status');
  });

  it('skips empty frames', async () => {
    const response = buildResponse(['\n\n\n\nevent: done\ndata: {}\n\n']);
    const events = await collectEvents(response);
    expect(events).toHaveLength(1);
    expect(events[0].event).toBe('done');
  });

  it('handles many small chunks correctly', async () => {
    const frame = 'event: status\ndata: {"step":"completed"}\n\n';
    const chunks = frame.split('').map((char) => char);
    const response = buildResponse(chunks);
    const events = await collectEvents(response);
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({ event: 'status', data: '{"step":"completed"}' });
  });

  it('handles an empty stream gracefully', async () => {
    const response = buildResponse([]);
    const events = await collectEvents(response);
    expect(events).toHaveLength(0);
  });

  it('yields events from multiple consecutive frames across three chunks', async () => {
    const response = buildResponse([
      'event: status\ndata: {"step":"upload_received"}\n\nevent: partial\n',
      'data: {"fullName":"Carol"}\n\n',
      'event: done\ndata: {"fullName":"Carol","email":"c@x.com"}\n\n',
    ]);
    const events = await collectEvents(response);
    expect(events).toHaveLength(3);
    expect(events[0].event).toBe('status');
    expect(events[1].event).toBe('partial');
    expect(events[2].event).toBe('done');
  });
});
