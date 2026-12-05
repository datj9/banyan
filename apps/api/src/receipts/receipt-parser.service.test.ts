import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ReceiptParserService } from './receipt-parser.service';

// Helper: create an async iterable from an array of partials
async function* iterableFrom<T>(items: T[]): AsyncGenerator<T> {
  for (const item of items) yield item;
}

function buildMockLlm(partials: Partial<Record<string, unknown>>[]) {
  return {
    maybeOcrFirst: vi.fn().mockResolvedValue(null), // vision path
    runObjectStreamFast: vi.fn().mockResolvedValue({
      partialObjectStream: iterableFrom(partials),
      settled: Promise.resolve(),
    }),
  };
}

function createService(llm: ReturnType<typeof buildMockLlm>) {
  return new ReceiptParserService(llm as never);
}

const FULL_RECEIPT = {
  vendor: 'Circle K',
  date: '2026-05-20',
  amount: 150000,
  currency: 'VND',
  category: 'meals' as const,
  taxAmount: null,
  notes: null,
};

describe('ReceiptParserService.parseStream', () => {
  let llm: ReturnType<typeof buildMockLlm>;
  let service: ReceiptParserService;

  beforeEach(() => {
    llm = buildMockLlm([
      { vendor: 'Circle K' },
      { vendor: 'Circle K', amount: 150000, currency: 'VND' },
      { vendor: 'Circle K', amount: 150000, currency: 'VND', date: '2026-05-20' },
      FULL_RECEIPT,
    ]);
    service = createService(llm);
  });

  it('yields partial events then a done event', async () => {
    const events: { type: string; data: unknown }[] = [];
    for await (const event of service.parseStream('user-1', Buffer.from('img'), 'image/png')) {
      events.push(event);
    }

    // 4 partials + 1 done = 5 events
    expect(events).toHaveLength(5);

    const partials = events.filter((e) => e.type === 'partial');
    expect(partials).toHaveLength(4);
    expect(partials[0].data).toEqual({ vendor: 'Circle K' });

    const done = events.find((e) => e.type === 'done')!;
    expect(done.type).toBe('done');
    expect((done.data as Record<string, unknown>).vendor).toBe('Circle K');
    expect((done.data as Record<string, unknown>).ocrSource).toBe('vision');
    expect((done.data as Record<string, unknown>).ocrConfidence).toBe(1);
  });

  it('yields error event when LLM stream fails', async () => {
    llm.runObjectStreamFast.mockRejectedValue(new Error('LLM down'));
    const events: { type: string; data: unknown }[] = [];
    for await (const event of service.parseStream('user-1', Buffer.from('img'), 'image/png')) {
      events.push(event);
    }

    expect(events).toHaveLength(1);
    expect(events[0].type).toBe('error');
    expect((events[0].data as Record<string, unknown>).message).toBe('Receipt extraction failed');
  });

  it('sets requiresReview=true when vendor is empty', async () => {
    llm = buildMockLlm([{ ...FULL_RECEIPT, vendor: '' }]);
    service = createService(llm);

    const events: { type: string; data: unknown }[] = [];
    for await (const event of service.parseStream('user-1', Buffer.from('img'), 'image/png')) {
      events.push(event);
    }

    const done = events.find((e) => e.type === 'done')!;
    expect((done.data as Record<string, unknown>).requiresReview).toBe(true);
  });

  it('uses OCR path when maybeOcrFirst returns text', async () => {
    llm.maybeOcrFirst.mockResolvedValue({
      source: 'tesseract' as const,
      confidence: 0.85,
      text: 'Circle K receipt...',
    });

    const events: { type: string; data: unknown }[] = [];
    for await (const event of service.parseStream('user-1', Buffer.from('img'), 'image/png')) {
      events.push(event);
    }

    const done = events.find((e) => e.type === 'done')!;
    expect((done.data as Record<string, unknown>).ocrSource).toBe('tesseract');
    expect((done.data as Record<string, unknown>).ocrConfidence).toBe(0.85);
    expect((done.data as Record<string, unknown>).rawText).toBe('Circle K receipt...');

    // Should have called with prompt containing OCR text
    const callArgs = llm.runObjectStreamFast.mock.calls[0][1];
    expect(callArgs.prompt).toContain('Circle K receipt...');
    expect(callArgs.messages).toBeUndefined();
  });

  it('instructs the model to sum activity logs but use final totals for normal invoices', async () => {
    const events: { type: string; data: unknown }[] = [];
    for await (const event of service.parseStream('user-1', Buffer.from('img'), 'image/png')) {
      events.push(event);
    }

    const callArgs = llm.runObjectStreamFast.mock.calls[0][1];
    const instruction = callArgs.messages[0].content[1].text;
    expect(instruction).toContain('For a normal receipt or invoice');
    expect(instruction).toContain('extract the final grand total/payable amount');
    expect(instruction).toContain('For an activity log, order history, trip history');
    expect(instruction).toContain('combine all visible reimbursable transaction line amounts');
    expect(instruction).toContain('instead of selecting only the last row');
  });
});
