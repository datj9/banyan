import { describe, expect, it, vi, beforeEach } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import PDFDocument from 'pdfkit';
import {
  CvParserService,
  extractJsonObject,
  normaliseCandidateAliases,
} from '@/cv/cv-parser.service';
import type { LlmService } from '@/llm/llm.service';
import { OcrService } from '@/ocr/ocr.service';

const parsedCandidate = {
  fullName: 'Ada Lovelace',
  email: 'ada@example.com',
  phone: null,
  location: null,
  positionApplied: 'Senior Engineer',
  summary: 'Experienced engineer.',
  skills: ['TypeScript'],
  experience: [],
  education: [],
  languages: null,
};

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const DOCX_FIXTURE = Buffer.from(
  'UEsDBBQAAAAIADlX2lx5bjPX6AAAAK0BAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbH1QyU7DMBD9FWuuKHHggBCK0wPLETiUDxjZk8SqN3nc0v49Tlt6QIXjzFv1+tXeO7GjzDYGBbdtB4KCjsaGScHn+rV5AMEFg0EXAyk4EMNq6NeHRCyqNrCCuZT0KCXrmTxyGxOFiowxeyz1zJNMqDc4kbzrunupYygUSlMWDxj6Zxpx64p42df3qUcmxyCeTsQlSwGm5KzGUnG5C+ZXSnNOaKvyyOHZJr6pBJBXExbk74Cz7r0Ok60h8YG5vKGvLPkVs5Em6q2vyvZ/mys94zhaTRf94pZy1MRcF/euvSAebfjpL49zD99QSwMEFAAAAAgAOVfaXJv9N+qtAAAAKQEAAAsAAABfcmVscy8ucmVsc43POw7CMAwG4KtE3mlaBoRQ0y4IqSsqB7ASN61oHkrCo7cnAwNFDIy2f3+W6/ZpZnanECdnBVRFCYysdGqyWsClP232wGJCq3B2lgQsFKFt6jPNmPJKHCcfWTZsFDCm5A+cRzmSwVg4TzZPBhcMplwGzT3KK2ri27Lc8fBpwNpknRIQOlUB6xdP/9huGCZJRydvhmz6ceIrkWUMmpKAhwuKq3e7yCzwpuarF5sXUEsDBBQAAAAIADlX2lwoPk8qvwAAADUBAAARAAAAd29yZC9kb2N1bWVudC54bWyFj8FqwzAMhl/F+L4466GMkKTtoT311u0BNFtLDbZkZLdp335xoQzGYJdPSPr4kfrNLQZ1RcmeadCvTasVkmXnaRr0x/vh5U2rXIAcBCYc9B2z3oz93Dm2l4hU1BJAuZsHfS4ldcZke8YIueGEtOy+WCKUpZXJzCwuCVvMecmPwazadm0ieNI18pPdvdZUIRVl3DlQR75iAIu9qZNKeTD9lsHBFm8QU8DGcvzXPyF5FrWnyROi/OGb51Xm5+PxG1BLAQIUAxQAAAAIADlX2lx5bjPX6AAAAK0BAAATAAAAAAAAAAAAAACAAQAAAABbQ29udGVudF9UeXBlc10ueG1sUEsBAhQDFAAAAAgAOVfaXJv9N+qtAAAAKQEAAAsAAAAAAAAAAAAAAIABGQEAAF9yZWxzLy5yZWxzUEsBAhQDFAAAAAgAOVfaXCg+Tyq/AAAANQEAABEAAAAAAAAAAAAAAIAB7wEAAHdvcmQvZG9jdW1lbnQueG1sUEsFBgAAAAADAAMAuQAAAN0CAAAAAA==',
  'base64',
);

async function renderPdf(text: string): Promise<Buffer> {
  const doc = new PDFDocument();
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<void>((resolve) => doc.on('end', resolve));
  doc.text(text);
  doc.end();
  await done;
  return Buffer.concat(chunks);
}

// OcrService stub: extractText is a bare mock; the PDF helpers delegate to the
// real implementation by default so tests that feed real PDFs keep working.
// Tests force a branch by spying on the stub via ocrOf(service).
const realOcr = new OcrService();
function makeOcr(overrides: Partial<OcrService> = {}): OcrService {
  return {
    extractText: vi.fn(),
    extractPdfText: vi.fn((buffer: Buffer) => realOcr.extractPdfText(buffer)),
    renderPdfPagesToPng: vi.fn((buffer: Buffer) => realOcr.renderPdfPagesToPng(buffer)),
    ...overrides,
  } as unknown as OcrService;
}

function ocrOf(service: CvParserService): OcrService {
  return (service as unknown as { ocr: OcrService }).ocr;
}

// Helper: create an async iterable from an array of values
async function* iterableFrom<T>(items: T[]): AsyncGenerator<T> {
  for (const item of items) yield item;
}

// Build a pre-rejected promise in a way that suppresses Node's unhandled-
// rejection warning between the constructor and the eventual `await` inside
// the parser. The trick: create the rejected promise, attach a no-op catch
// immediately, then re-attach a NEW throwable promise that re-throws on
// await. The catch silences Node; the parser's `try/catch` still observes
// the rejection because the parsed promise re-rejects with the same error.
//
// (We can't simply `.catch(() => undefined)` — that would resolve the promise
// to undefined and the parser would not catch it. We need the rejection to
// propagate to the consumer, but not to the Node unhandled-rejection tracker
// during the brief window before the consumer attaches its handler.)
function rejectedStreamObject(err: Error): Promise<never> {
  const p = Promise.reject(err);
  // Silence the unhandled-rejection tracker. The actual `await object` in
  // CvParserService will still see the rejection because Node's rejection
  // tracking only fires if NO handler is attached within the same tick —
  // and once the test microtask runs, the parser's `await` is queued.
  p.catch(() => {});
  return p;
}

function makeService(
  llmOverrides: Partial<LlmService> = {},
  ocrOverrides: Partial<OcrService> = {},
) {
  const ocr = makeOcr(ocrOverrides);
  const llm = {
    maybeOcrFirst: vi.fn().mockResolvedValue(null),
    runObjectFast: vi.fn(),
    runObjectDefault: vi.fn().mockRejectedValue(new Error('default model failed')),
    runObjectStreamFast: vi.fn().mockResolvedValue({
      partialObjectStream: iterableFrom([]),
      settled: Promise.resolve(),
    }),
    modelName: vi.fn(async (fast: boolean) => (fast ? 'test/fast' : 'test/default')),
    ...llmOverrides,
  } as unknown as LlmService;

  return { service: new CvParserService(ocr, llm), llm, ocr };
}

describe('CvParserService', () => {
  it('retries a PDF scan with extracted text when multimodal structured output fails', async () => {
    const pdf = await renderPdf('Ada Lovelace\nada@example.com\nSenior Engineer');
    const runObjectFast = vi
      .fn()
      .mockRejectedValueOnce(new Error('No object generated: could not parse the response.'))
      .mockResolvedValueOnce({ object: parsedCandidate });
    const { service, llm, ocr } = makeService({ runObjectFast } as Partial<LlmService>);

    const result = await service.parse('user-1', pdf, 'application/pdf');

    expect(result.fullName).toBe('Ada Lovelace');
    expect(result.rawText).toContain('ada@example.com');
    expect(result.ocrSource).toBe('pdf-text');
    expect(runObjectFast).toHaveBeenCalledTimes(2);
    expect(llm.runObjectDefault as unknown as ReturnType<typeof vi.fn>).toHaveBeenCalledTimes(1);
    expect(runObjectFast.mock.calls[1]?.[1]).toEqual(
      expect.objectContaining({ prompt: expect.stringContaining('Ada Lovelace') }),
    );
    expect(llm.maybeOcrFirst).toHaveBeenCalledWith(pdf, 'application/pdf');
    expect(ocr.extractText).not.toHaveBeenCalled();
  });

  it('returns a clean 400 when a PDF cannot be read by model, text extraction, or OCR', async () => {
    const runObjectFast = vi.fn().mockRejectedValue(new Error('No object generated'));
    const { service } = makeService(
      { runObjectFast } as Partial<LlmService>,
      {
        extractText: vi
          .fn()
          .mockRejectedValue(new BadRequestException('PDF OCR requires Google Vision API.')),
      } as Partial<OcrService>,
    );

    await expect(
      service.parse('user-1', Buffer.from('%PDF-1.4\n%%EOF'), 'application/pdf'),
    ).rejects.toThrow(BadRequestException);
  });

  it('sends image CVs directly to the fast vision model before OCR', async () => {
    const runObjectFast = vi.fn().mockResolvedValue({ object: parsedCandidate });
    const { service, ocr } = makeService({ runObjectFast } as Partial<LlmService>);

    const result = await service.parse('user-1', Buffer.from('image-bytes'), 'image/png');

    expect(result.fullName).toBe('Ada Lovelace');
    expect(result.ocrSource).toBe('vision');
    expect(result.rawText).toBe('');
    expect(runObjectFast).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        messages: [
          expect.objectContaining({
            content: expect.arrayContaining([
              expect.objectContaining({ type: 'image', mediaType: 'image/png' }),
            ]),
          }),
        ],
      }),
    );
    expect(ocr.extractText).not.toHaveBeenCalled();
  });

  it('tries the default model when fast direct image extraction fails', async () => {
    const runObjectFast = vi.fn().mockRejectedValueOnce(new Error('fast model cannot see image'));
    const runObjectDefault = vi.fn().mockResolvedValueOnce({ object: parsedCandidate });
    const { service, ocr } = makeService({
      runObjectFast,
      runObjectDefault,
    } as Partial<LlmService>);

    const result = await service.parse('user-1', Buffer.from('image-bytes'), 'image/jpeg');

    expect(result.fullName).toBe('Ada Lovelace');
    expect(runObjectDefault).toHaveBeenCalledTimes(1);
    expect(ocr.extractText).not.toHaveBeenCalled();
  });

  it('normalises provider alias fields from vision model error text', async () => {
    const aliasError = Object.assign(new Error('response did not match schema'), {
      text: `\`\`\`json
{
  "name": "John Doe",
  "email": "JOHN.DOE@EXAMPLE.COM",
  "phone": "+1 555 0100",
  "location": "New York",
  "position": "Software Engineer",
  "summary": "Backend engineer",
  "skills": ["TypeScript", "Node", "Postgres"],
  "experience": [{"employer": "ACME Corp", "title": "Engineer", "start_date": "2020", "end_date": "2024"}],
  "education": [{"institution": "State University", "degree": "BS Computer Science", "graduation_date": "2019"}],
  "languages": ["English"]
}
\`\`\``,
    });
    const runObjectFast = vi.fn().mockRejectedValueOnce(new Error('fast model cannot see image'));
    const runObjectDefault = vi.fn().mockRejectedValueOnce(aliasError);
    const { service, ocr } = makeService({
      runObjectFast,
      runObjectDefault,
    } as Partial<LlmService>);

    const result = await service.parse('user-1', Buffer.from('image-bytes'), 'image/png');

    expect(result).toEqual(
      expect.objectContaining({
        fullName: 'John Doe',
        email: 'JOHN.DOE@EXAMPLE.COM',
        positionApplied: 'Software Engineer',
        skills: ['TypeScript', 'Node', 'Postgres'],
        languages: ['English'],
        ocrSource: 'vision',
      }),
    );
    expect(result.experience[0]).toEqual(
      expect.objectContaining({
        company: 'ACME Corp',
        role: 'Engineer',
        startDate: '2020',
        endDate: '2024',
      }),
    );
    expect(result.education[0]).toEqual(
      expect.objectContaining({
        institution: 'State University',
        degree: 'BS Computer Science',
        year: '2019',
      }),
    );
    expect(ocr.extractText).not.toHaveBeenCalled();
  });

  it('extracts DOCX text locally and sends text to the LLM', async () => {
    const runObjectFast = vi.fn().mockResolvedValue({ object: parsedCandidate });
    const { service } = makeService({ runObjectFast } as Partial<LlmService>);

    const result = await service.parse('user-1', DOCX_FIXTURE, DOCX_MIME);

    expect(result.fullName).toBe('Ada Lovelace');
    expect(result.rawText).toContain('ada@example.com');
    expect(result.ocrSource).toBe('docx-text');
    expect(runObjectFast).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ prompt: expect.stringContaining('Ada Lovelace') }),
    );
  });
});

describe('CvParserService.parseStream', () => {
  const FULL_PARTIAL = {
    fullName: 'Ada Lovelace',
    email: 'ada@example.com',
    phone: null,
    positionApplied: 'Senior Engineer',
    skills: ['TypeScript'],
    summary: 'Experienced engineer.',
  };

  let llm: ReturnType<typeof vi.fn> & { [key: string]: ReturnType<typeof vi.fn> };
  let service: CvParserService;

  beforeEach(() => {
    const partials = [{ fullName: 'Ada Lovelace' }, { ...FULL_PARTIAL }];
    llm = {
      maybeOcrFirst: vi.fn().mockResolvedValue(null),
      runObjectStreamFast: vi.fn().mockResolvedValue({
        partialObjectStream: iterableFrom(partials),
        object: Promise.resolve({ ...FULL_PARTIAL, location: null }),
        settled: Promise.resolve(),
      }),
      // Non-streaming fallback used when the streaming/repaired path produces
      // no schema-valid object. Default: reject so pre-existing tests
      // asserting cv_scan_failed still pass without each having to override.
      runObjectFast: vi.fn().mockRejectedValue(new Error('fallback LLM failure (test default)')),
      modelName: vi.fn(async (fast: boolean) => (fast ? 'test/fast' : 'test/default')),
    } as unknown as typeof llm;
    const ocr = makeOcr();
    service = new CvParserService(ocr, llm as unknown as LlmService);
  });

  it('emits status events in order then partial events then done', async () => {
    const events: { type: string; data: unknown }[] = [];
    for await (const event of service.parseStream('user-1', Buffer.from('img'), 'image/png')) {
      events.push(event);
    }

    const types = events.map((e) => e.type);
    expect(types).toContain('status');
    expect(types).toContain('partial');
    expect(types).toContain('done');

    // status events appear before partial events
    const firstPartialIndex = types.indexOf('partial');
    const firstStatusIndex = types.indexOf('status');
    expect(firstStatusIndex).toBeLessThan(firstPartialIndex);

    // done event appears at the end (after completed status step)
    expect(types).toContain('done');
  });

  it('emits partial events with cv fields from the stream', async () => {
    const events: { type: string; data: unknown }[] = [];
    for await (const event of service.parseStream('user-1', Buffer.from('img'), 'image/png')) {
      events.push(event);
    }

    const partials = events.filter((e) => e.type === 'partial');
    expect(partials.length).toBeGreaterThan(0);
    const firstPartial = partials[0].data as Record<string, unknown>;
    expect(firstPartial['fullName']).toBe('Ada Lovelace');
  });

  it('emits done event with final cv fields but without rawText', async () => {
    const events: { type: string; data: unknown }[] = [];
    for await (const event of service.parseStream('user-1', Buffer.from('img'), 'image/png')) {
      events.push(event);
    }

    const done = events.find((e) => e.type === 'done');
    expect(done).toBeDefined();
    const doneData = done!.data as Record<string, unknown>;
    expect(doneData['fullName']).toBe('Ada Lovelace');
    // rawText must NOT appear in streaming SSE payload (spec requirement)
    expect(doneData['rawText']).toBeUndefined();
  });

  it('uses the validated object for done when partials stream empty (strict backend)', async () => {
    // Reproduces the prod bug: a strict structured-output backend wraps its JSON
    // so partialObjectStream yields only empty objects, but the SDK-validated
    // `object` promise still resolves to the real candidate. done must reflect it.
    llm['runObjectStreamFast'].mockResolvedValue({
      partialObjectStream: iterableFrom([{}, {}]),
      object: Promise.resolve({ ...FULL_PARTIAL, location: 'Hanoi' }),
      settled: Promise.resolve(),
    });

    const events: { type: string; data: unknown }[] = [];
    for await (const event of service.parseStream('user-1', Buffer.from('img'), 'image/png')) {
      events.push(event);
    }

    const done = events.find((e) => e.type === 'done');
    expect(done).toBeDefined();
    const doneData = done!.data as Record<string, unknown>;
    // These values come from the validated `object`, not the empty partials.
    expect(doneData['fullName']).toBe('Ada Lovelace');
    expect(doneData['email']).toBe('ada@example.com');
    expect(doneData['location']).toBe('Hanoi');
    expect(events.find((e) => e.type === 'error')).toBeUndefined();
  });

  it('emits a safe error when neither partials nor validated object are usable', async () => {
    llm['runObjectStreamFast'].mockResolvedValue({
      partialObjectStream: iterableFrom([{}]),
      object: rejectedStreamObject(new Error('NoObjectGeneratedError: raw model text')),
      settled: Promise.resolve(),
    });

    const events: { type: string; data: unknown }[] = [];
    for await (const event of service.parseStream('user-1', Buffer.from('img'), 'image/png')) {
      events.push(event);
    }

    expect(events.find((e) => e.type === 'done')).toBeUndefined();
    const errorEvent = events.find((e) => e.type === 'error');
    expect(errorEvent).toBeDefined();
    const errorData = errorEvent!.data as Record<string, unknown>;
    expect(errorData['code']).toBe('cv_scan_failed');
    // The raw model text / error must never leak into the SSE payload.
    expect(JSON.stringify(errorData)).not.toContain('NoObjectGeneratedError');
    expect(JSON.stringify(errorData)).not.toContain('raw model text');
  });

  it('emits status steps including upload_received and completed', async () => {
    const events: { type: string; data: unknown }[] = [];
    for await (const event of service.parseStream('user-1', Buffer.from('img'), 'image/png')) {
      events.push(event);
    }

    const steps = events
      .filter((e) => e.type === 'status')
      .map((e) => (e.data as Record<string, unknown>)['step']);

    expect(steps).toContain('upload_received');
    expect(steps).toContain('completed');
  });

  it('emits a safe generic error event on LLM failure without raw text', async () => {
    llm['runObjectStreamFast'].mockRejectedValue(new Error('LLM provider down'));

    const events: { type: string; data: unknown }[] = [];
    for await (const event of service.parseStream('user-1', Buffer.from('img'), 'image/png')) {
      events.push(event);
    }

    expect(events.length).toBeGreaterThan(0);
    const errorEvent = events.find((e) => e.type === 'error');
    expect(errorEvent).toBeDefined();
    const errorData = errorEvent!.data as Record<string, unknown>;
    expect(errorData['code']).toBe('cv_scan_failed');
    // must not contain raw text, stack traces, or PII
    expect(JSON.stringify(errorData)).not.toContain('LLM provider down');
  });

  it('uses OCR path when maybeOcrFirst returns text', async () => {
    llm['maybeOcrFirst'].mockResolvedValue({
      source: 'tesseract',
      confidence: 0.9,
      text: 'Ada Lovelace cv text...',
    });

    const events: { type: string; data: unknown }[] = [];
    for await (const event of service.parseStream('user-1', Buffer.from('img'), 'image/png')) {
      events.push(event);
    }

    const callArgs = (llm['runObjectStreamFast'] as ReturnType<typeof vi.fn>).mock.calls[0][1];
    expect(callArgs.prompt).toContain('Ada Lovelace cv text...');
  });
});

// HR-44 follow-up: when the streamed/repaired path yields no schema-valid
// object (the cv_scan_no_object condition in production), parseStream now runs
// ONE non-streaming fallback before giving up. The next block covers that
// fallback: it must succeed when runObjectFast produces a valid object, and
// must still surface cv_scan_failed when both primary and fallback fail.

describe('CvParserService.parseStream — HR-44 fallback path', () => {
  const FULL_PARTIAL = {
    fullName: 'Ada Lovelace',
    email: 'ada@example.com',
    phone: null,
    positionApplied: 'Senior Engineer',
    skills: ['TypeScript'],
    summary: 'Experienced engineer.',
  };

  function makeServiceForFallback() {
    const llm = {
      maybeOcrFirst: vi.fn().mockResolvedValue(null),
      runObjectStreamFast: vi.fn(),
      runObjectFast: vi.fn(),
      modelName: vi.fn(),
    } as unknown as LlmService;
    const ocr = makeOcr();
    const service = new CvParserService(ocr, llm);
    return { service, llm };
  }

  it('runs a non-streaming fallback when the streaming object fails and no partial was usable', async () => {
    const { service, llm } = makeServiceForFallback();

    // Primary streaming call: partials empty AND validated object rejects —
    // exactly the cv_scan_no_object condition from prod.
    (llm.runObjectStreamFast as ReturnType<typeof vi.fn>).mockResolvedValue({
      partialObjectStream: iterableFrom([{}]),
      object: rejectedStreamObject(new Error('NoObjectGeneratedError: raw wrapped text')),
      settled: Promise.resolve(),
    });

    // Fallback succeeds with a clean object.
    (llm.runObjectFast as ReturnType<typeof vi.fn>).mockResolvedValue({
      object: { ...FULL_PARTIAL, location: 'Hanoi' },
    });

    const events: { type: string; data: unknown }[] = [];
    for await (const event of service.parseStream('user-1', Buffer.from('img'), 'image/png')) {
      events.push(event);
    }

    // The fallback must have been called exactly once with a directive that
    // tells the model to drop markdown/prose wrapping.
    expect(llm.runObjectFast).toHaveBeenCalledTimes(1);
    const fallbackArgs = (llm.runObjectFast as ReturnType<typeof vi.fn>).mock.calls[0][1];
    // Image branch builds `messages`, not `prompt`. The directive must appear
    // in the last text part of the user content.
    const textParts = (
      fallbackArgs.messages[0].content as Array<{ type: string; text?: string }>
    ).filter((p) => p.type === 'text');
    expect(textParts[textParts.length - 1].text).toContain(
      'Return ONLY the raw JSON object, no markdown, no prose.',
    );

    // Fallback result must surface as a successful `done` event.
    const done = events.find((e) => e.type === 'done');
    expect(done).toBeDefined();
    const doneData = done!.data as Record<string, unknown>;
    expect(doneData['fullName']).toBe('Ada Lovelace');
    expect(doneData['email']).toBe('ada@example.com');
    expect(doneData['location']).toBe('Hanoi');
    expect(events.find((e) => e.type === 'error')).toBeUndefined();
  });

  it('forwards the abortSignal to the non-streaming fallback (timeout / disconnect contract)', async () => {
    const { service, llm } = makeServiceForFallback();
    const abortController = new AbortController();

    (llm.runObjectStreamFast as ReturnType<typeof vi.fn>).mockResolvedValue({
      partialObjectStream: iterableFrom([{}]),
      object: rejectedStreamObject(new Error('NoObjectGeneratedError')),
      settled: Promise.resolve(),
    });
    (llm.runObjectFast as ReturnType<typeof vi.fn>).mockResolvedValue({
      object: { ...FULL_PARTIAL, location: null },
    });

    const events: { type: string; data: unknown }[] = [];
    for await (const event of service.parseStream(
      'user-1',
      Buffer.from('img'),
      'image/png',
      abortController.signal,
    )) {
      events.push(event);
    }

    const fallbackArgs = (llm.runObjectFast as ReturnType<typeof vi.fn>).mock.calls[0][1];
    expect(fallbackArgs.abortSignal).toBe(abortController.signal);
  });

  it('appends the raw-JSON directive to multimodal messages fallback (PDF)', async () => {
    const { service, llm } = makeServiceForFallback();

    (llm.runObjectStreamFast as ReturnType<typeof vi.fn>).mockResolvedValue({
      partialObjectStream: iterableFrom([{}]),
      object: rejectedStreamObject(new Error('NoObjectGeneratedError')),
      settled: Promise.resolve(),
    });
    (llm.runObjectFast as ReturnType<typeof vi.fn>).mockResolvedValue({
      object: { ...FULL_PARTIAL, location: null },
    });

    // Force the PDF rendering branch deterministically. Mocking the renderer
    // keeps this test independent of poppler/pdftoppm being installed on the
    // host (CI runners lack it; without this the code falls through to the
    // pdf-text branch and the assertion below fails).
    vi.spyOn(ocrOf(service), 'renderPdfPagesToPng').mockResolvedValue([Buffer.from('png-a')]);

    const events: { type: string; data: unknown }[] = [];
    for await (const event of service.parseStream(
      'user-1',
      Buffer.from('pdf'),
      'application/pdf',
    )) {
      events.push(event);
    }

    expect(llm.runObjectFast).toHaveBeenCalledTimes(1);
    const fallbackArgs = (llm.runObjectFast as ReturnType<typeof vi.fn>).mock.calls[0][1];
    // Fallback uses `messages` (preserves the attachment) and the last text
    // part must include the raw-JSON directive so the model stops wrapping.
    expect(Array.isArray(fallbackArgs.messages)).toBe(true);
    const textParts = (
      fallbackArgs.messages[0].content as Array<{ type: string; text?: string }>
    ).filter((p) => p.type === 'text');
    expect(textParts.length).toBeGreaterThan(0);
    expect(textParts[textParts.length - 1].text).toContain(
      'Return ONLY the raw JSON object, no markdown, no prose.',
    );
    expect(events.find((e) => e.type === 'error')).toBeUndefined();
  });

  it('does not invoke the fallback when the streaming call succeeds', async () => {
    const { service, llm } = makeServiceForFallback();

    (llm.runObjectStreamFast as ReturnType<typeof vi.fn>).mockResolvedValue({
      partialObjectStream: iterableFrom([{ fullName: 'Ada Lovelace' }]),
      object: Promise.resolve({ ...FULL_PARTIAL, location: null }),
      settled: Promise.resolve(),
    });
    (llm.runObjectFast as ReturnType<typeof vi.fn>).mockResolvedValue({
      object: { ...FULL_PARTIAL, location: null },
    });

    const events: { type: string; data: unknown }[] = [];
    for await (const event of service.parseStream('user-1', Buffer.from('img'), 'image/png')) {
      events.push(event);
    }

    // Success path is unchanged: zero extra LLM calls.
    expect(llm.runObjectFast).not.toHaveBeenCalled();
    expect(events.find((e) => e.type === 'done')).toBeDefined();
    expect(events.find((e) => e.type === 'error')).toBeUndefined();
  });

  it('does not invoke the fallback when streaming fails but partials were usable', async () => {
    const { service, llm } = makeServiceForFallback();

    (llm.runObjectStreamFast as ReturnType<typeof vi.fn>).mockResolvedValue({
      partialObjectStream: iterableFrom([{ ...FULL_PARTIAL }]),
      object: rejectedStreamObject(new Error('NoObjectGeneratedError')),
      settled: Promise.resolve(),
    });
    (llm.runObjectFast as ReturnType<typeof vi.fn>).mockResolvedValue({
      object: { ...FULL_PARTIAL, location: null },
    });

    const events: { type: string; data: unknown }[] = [];
    for await (const event of service.parseStream('user-1', Buffer.from('img'), 'image/png')) {
      events.push(event);
    }

    // Partial had usable fields, so we trust it and skip the fallback call.
    expect(llm.runObjectFast).not.toHaveBeenCalled();
    expect(events.find((e) => e.type === 'done')).toBeDefined();
  });

  it('still emits cv_scan_failed when both primary and fallback fail', async () => {
    const { service, llm } = makeServiceForFallback();

    (llm.runObjectStreamFast as ReturnType<typeof vi.fn>).mockResolvedValue({
      partialObjectStream: iterableFrom([{}]),
      object: rejectedStreamObject(new Error('NoObjectGeneratedError: raw model text')),
      settled: Promise.resolve(),
    });
    (llm.runObjectFast as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error('NoObjectGeneratedError: fallback also failed'),
    );

    const events: { type: string; data: unknown }[] = [];
    for await (const event of service.parseStream('user-1', Buffer.from('img'), 'image/png')) {
      events.push(event);
    }

    // Fallback was attempted exactly once.
    expect(llm.runObjectFast).toHaveBeenCalledTimes(1);
    // No `done` event, only the safe `cv_scan_failed` error — no raw text leak.
    expect(events.find((e) => e.type === 'done')).toBeUndefined();
    const errorEvent = events.find((e) => e.type === 'error');
    expect(errorEvent).toBeDefined();
    const errorData = errorEvent!.data as Record<string, unknown>;
    expect(errorData['code']).toBe('cv_scan_failed');
    const serialised = JSON.stringify(errorData);
    expect(serialised).not.toContain('NoObjectGeneratedError');
    expect(serialised).not.toContain('raw model text');
    expect(serialised).not.toContain('fallback also failed');
  });
});

// HR-44 follow-up: chat-completions gateways (openai-compatible) silently
// drop PDF `file` content parts. parseStream must render the PDF to PNG image
// parts (same shape the native-image branch uses), fall back to locally
// extracted PDF text when rendering fails, and surface the safe cv_scan_failed
// error when neither yields content.
describe('CvParserService.parseStream — PDF image-render path (HR-44)', () => {
  const FULL_PARTIAL = {
    fullName: 'Ada Lovelace',
    email: 'ada@example.com',
    phone: null,
    positionApplied: 'Senior Engineer',
    skills: ['TypeScript'],
    summary: 'Experienced engineer.',
  };

  function makePdfService() {
    const llm = {
      maybeOcrFirst: vi.fn().mockResolvedValue(null),
      runObjectStreamFast: vi.fn(),
      runObjectFast: vi.fn(),
      modelName: vi.fn(),
    } as unknown as LlmService;
    const ocr = makeOcr();
    const service = new CvParserService(ocr, llm);
    return { service, llm };
  }

  it('renders the PDF to image parts (not a file part) and streams them to runObjectStreamFast', async () => {
    const { service, llm } = makePdfService();

    const pageA = Buffer.from('png-bytes-a');
    const pageB = Buffer.from('png-bytes-b');
    vi.spyOn(ocrOf(service), 'renderPdfPagesToPng').mockResolvedValue([pageA, pageB]);
    const extractSpy = vi.spyOn(ocrOf(service), 'extractPdfText');
    (llm.runObjectStreamFast as ReturnType<typeof vi.fn>).mockResolvedValue({
      partialObjectStream: iterableFrom([{ ...FULL_PARTIAL }]),
      object: Promise.resolve({ ...FULL_PARTIAL, location: 'Hanoi' }),
      settled: Promise.resolve(),
    });

    const events: { type: string; data: unknown }[] = [];
    for await (const event of service.parseStream(
      'user-1',
      Buffer.from('%PDF-1.4'),
      'application/pdf',
    )) {
      events.push(event);
    }

    // Text fallback must NOT run when rendering succeeds.
    expect(extractSpy).not.toHaveBeenCalled();
    expect(llm.runObjectStreamFast).toHaveBeenCalledTimes(1);
    const args = (llm.runObjectStreamFast as ReturnType<typeof vi.fn>).mock.calls[0][1];
    expect(args.messages).toBeDefined();
    const content = args.messages[0].content as Array<{
      type: string;
      image?: string;
      mediaType?: string;
    }>;
    // Two image parts (one per page) followed by the instruction text part.
    const imageParts = content.filter((p) => p.type === 'image');
    expect(imageParts).toHaveLength(2);
    for (const part of imageParts) {
      expect(part.type).toBe('image');
      expect(part.mediaType).toBe('image/png');
      expect(typeof part.image).toBe('string');
      expect(part.image.length).toBeGreaterThan(0);
    }
    // No file part anywhere — the gateway would drop it.
    expect(content.some((p) => p.type === 'file')).toBe(false);
    // Last content part is the instruction text.
    const textParts = content.filter((p) => p.type === 'text');
    expect(textParts[textParts.length - 1].type).toBe('text');
    // Image base64 mirrors the rendered buffers.
    expect(imageParts[0].image).toBe(pageA.toString('base64'));
    expect(imageParts[1].image).toBe(pageB.toString('base64'));

    // Happy path: populated candidate surfaced via `done`.
    const done = events.find((e) => e.type === 'done');
    expect(done).toBeDefined();
    const doneData = done!.data as Record<string, unknown>;
    expect(doneData['fullName']).toBe('Ada Lovelace');
    expect(doneData['location']).toBe('Hanoi');
    expect(events.find((e) => e.type === 'error')).toBeUndefined();
  });

  it('forwards image-part messages to the non-streaming fallback (fallbackMessages)', async () => {
    const { service, llm } = makePdfService();

    vi.spyOn(ocrOf(service), 'renderPdfPagesToPng').mockResolvedValue([Buffer.from('png-a')]);
    (llm.runObjectStreamFast as ReturnType<typeof vi.fn>).mockResolvedValue({
      partialObjectStream: iterableFrom([{}]),
      object: rejectedStreamObject(new Error('NoObjectGeneratedError: wrapped text')),
      settled: Promise.resolve(),
    });
    (llm.runObjectFast as ReturnType<typeof vi.fn>).mockResolvedValue({
      object: { ...FULL_PARTIAL, location: null },
    });

    const events: { type: string; data: unknown }[] = [];
    for await (const event of service.parseStream(
      'user-1',
      Buffer.from('%PDF-1.4'),
      'application/pdf',
    )) {
      events.push(event);
    }

    // Fallback re-sends the SAME image-part messages (never a file part).
    expect(llm.runObjectFast).toHaveBeenCalledTimes(1);
    const fallbackArgs = (llm.runObjectFast as ReturnType<typeof vi.fn>).mock.calls[0][1];
    expect(Array.isArray(fallbackArgs.messages)).toBe(true);
    const content = fallbackArgs.messages[0].content as Array<{ type: string }>;
    expect(content.some((p) => p.type === 'image')).toBe(true);
    expect(content.some((p) => p.type === 'file')).toBe(false);
    // The raw-JSON directive is appended to the last text part.
    const textParts = content.filter((p) => p.type === 'text') as Array<{
      type: string;
      text?: string;
    }>;
    expect(textParts[textParts.length - 1].text).toContain(
      'Return ONLY the raw JSON object, no markdown, no prose.',
    );
    expect(events.find((e) => e.type === 'error')).toBeUndefined();
  });

  it('falls back to extractPdfText as a text prompt when rendering returns no pages', async () => {
    const { service, llm } = makePdfService();

    vi.spyOn(ocrOf(service), 'renderPdfPagesToPng').mockResolvedValue([]);
    vi.spyOn(ocrOf(service), 'extractPdfText').mockResolvedValue('Ada Lovelace\nada@example.com');
    (llm.runObjectStreamFast as ReturnType<typeof vi.fn>).mockResolvedValue({
      partialObjectStream: iterableFrom([{ ...FULL_PARTIAL }]),
      object: Promise.resolve({ ...FULL_PARTIAL, location: null }),
      settled: Promise.resolve(),
    });

    const events: { type: string; data: unknown }[] = [];
    for await (const event of service.parseStream(
      'user-1',
      Buffer.from('%PDF-1.4'),
      'application/pdf',
    )) {
      events.push(event);
    }

    expect(llm.runObjectStreamFast).toHaveBeenCalledTimes(1);
    const args = (llm.runObjectStreamFast as ReturnType<typeof vi.fn>).mock.calls[0][1];
    // Text branch uses `prompt`, NOT `messages`.
    expect(args.prompt).toBeDefined();
    expect(args.messages).toBeUndefined();
    expect(args.prompt).toContain('CV text:');
    expect(args.prompt).toContain('Ada Lovelace');
    expect(events.find((e) => e.type === 'done')).toBeDefined();
  });

  it('throws the terminal cv_scan_no_object condition when render and text extraction both yield nothing', async () => {
    const { service, llm } = makePdfService();

    vi.spyOn(ocrOf(service), 'renderPdfPagesToPng').mockResolvedValue([]);
    vi.spyOn(ocrOf(service), 'extractPdfText').mockResolvedValue(null);

    const events: { type: string; data: unknown }[] = [];
    for await (const event of service.parseStream(
      'user-1',
      Buffer.from('%PDF-1.4'),
      'application/pdf',
    )) {
      events.push(event);
    }

    // No LLM call is made — terminal failure short-circuits before streaming.
    expect(llm.runObjectStreamFast).not.toHaveBeenCalled();
    expect(llm.runObjectFast).not.toHaveBeenCalled();
    expect(events.find((e) => e.type === 'done')).toBeUndefined();
    const errorEvent = events.find((e) => e.type === 'error');
    expect(errorEvent).toBeDefined();
    const errorData = errorEvent!.data as Record<string, unknown>;
    // Surfaced as the safe generic SSE code; the internal code must not leak.
    expect(errorData['code']).toBe('cv_scan_failed');
    expect(JSON.stringify(errorData)).not.toContain('cv_scan_no_object');
  });
});

describe('extractJsonObject (HR-44 trailing-comma repair)', () => {
  it('strips trailing commas in fenced JSON', () => {
    const parsed = extractJsonObject(
      '```json\n{"fullName":"Ada","skills":["TS","Node",]}\n```',
    ) as { fullName: string; skills: string[] } | null;

    expect(parsed).not.toBeNull();
    expect(parsed?.fullName).toBe('Ada');
    expect(parsed?.skills).toEqual(['TS', 'Node']);
  });

  it('strips trailing commas in balanced JSON recovered from prose', () => {
    const parsed = extractJsonObject('Here is the result: {"a":1,"b":2,} done.') as {
      a: number;
      b: number;
    } | null;

    expect(parsed).not.toBeNull();
    expect(parsed?.a).toBe(1);
    expect(parsed?.b).toBe(2);
  });

  it('returns null when the input has no parseable JSON', () => {
    expect(extractJsonObject('not json at all')).toBeNull();
  });
});

// HR-44 follow-up: the openai-compatible gateway (cx/gpt-5.5 via 9router) does
// NOT enforce the Zod schema, so the model returns a drifted shape. These tests
// pin the exact prod fixture and the parseStream recovery wiring.
describe('normaliseCandidateAliases (HR-44 schema drift)', () => {
  // The EXACT prod model output captured live (see spec). Top-level `candidate`
  // wrapper, name/headline aliases, work_experience, missing education/languages,
  // and extra fields that must be dropped (not error).
  const PROD_FIXTURE = {
    candidate: {
      name: 'Jane Doe',
      headline: 'Full-stack AI Engineer',
      location: 'Ho Chi Minh',
      email: 'jane.doe@example.com',
      phone: '(+84) 842693293',
      website: 'https://janedoe.example.com',
      summary: "I'm a Full Stack Engineer who loves building...",
    },
    skills: ['Node.js', 'TypeScript', 'PostgreSQL', 'Docker'],
    work_experience: [
      {
        title: 'Full Stack Engineer',
        employer: 'Acme',
        location: 'Ho Chi Minh',
        start_date: '2023-01',
        end_date: null,
        is_current: true,
        description: 'Build and maintain core fintech systems...',
        highlights: ['...'],
        technologies: ['AWS Lambda', 'PostgreSQL'],
      },
    ],
    document_metadata: { generated_on: '2026-04-12' },
  };

  it('maps the exact prod drifted fixture to a valid ParsedCv', () => {
    const parsed = normaliseCandidateAliases(PROD_FIXTURE);

    expect(parsed).not.toBeNull();
    expect(parsed!.fullName).toBe('Jane Doe');
    expect(parsed!.email).toBe('jane.doe@example.com');
    expect(parsed!.phone).toBe('(+84) 842693293');
    expect(parsed!.location).toBe('Ho Chi Minh');
    expect(parsed!.positionApplied).toBe('Full-stack AI Engineer');
    expect(parsed!.skills).toEqual(['Node.js', 'TypeScript', 'PostgreSQL', 'Docker']);
    expect(parsed!.experience).toHaveLength(1);
    expect(parsed!.experience[0]).toEqual(
      expect.objectContaining({
        company: 'Acme',
        role: 'Full Stack Engineer',
        startDate: '2023-01',
        endDate: null,
      }),
    );
    // Missing sections default to empty, not a validation error.
    expect(parsed!.education).toEqual([]);
    expect(parsed!.languages).toBeNull();
  });

  it('passes an already-flat, correct object through unchanged', () => {
    const flat = {
      fullName: 'Ada Lovelace',
      email: 'ada@example.com',
      phone: null,
      location: null,
      positionApplied: 'Senior Engineer',
      summary: 'Experienced engineer.',
      skills: ['TypeScript'],
      experience: [
        {
          company: 'Analytical Engines',
          role: 'Engineer',
          startDate: '2020',
          endDate: '2024',
          description: null,
        },
      ],
      education: [{ institution: 'State University', degree: 'BS', year: '2019' }],
      languages: ['English'],
    };

    const parsed = normaliseCandidateAliases(flat);

    expect(parsed).toEqual(flat);
  });

  it('returns null for genuinely empty / non-object input', () => {
    expect(normaliseCandidateAliases(null)).toBeNull();
    expect(normaliseCandidateAliases('not json')).toBeNull();
    expect(normaliseCandidateAliases([])).toBeNull();
  });
});

describe('CvParserService.parseStream — schema alias recovery (HR-44)', () => {
  // Build a fast-model error that carries the raw drifted model JSON in `.text`,
  // exactly as the AI SDK surfaces AI_NoObjectGeneratedError.
  function driftedObjectError(): Error {
    return Object.assign(new Error('AI_NoObjectGeneratedError: response did not match schema'), {
      text: JSON.stringify({
        candidate: {
          name: 'Jane Doe',
          headline: 'Full-stack AI Engineer',
          location: 'Ho Chi Minh',
          email: 'jane.doe@example.com',
          phone: '(+84) 842693293',
          summary: 'Full Stack Engineer.',
        },
        skills: ['Node.js', 'TypeScript'],
        work_experience: [
          {
            title: 'Full Stack Engineer',
            employer: 'Acme',
            start_date: '2023-01',
            end_date: null,
            description: 'Build core fintech systems.',
          },
        ],
      }),
    });
  }

  function makeService(llmOverrides: Partial<LlmService> = {}) {
    const llm = {
      maybeOcrFirst: vi.fn().mockResolvedValue(null),
      runObjectStreamFast: vi.fn(),
      runObjectFast: vi.fn(),
      modelName: vi.fn(async (fast: boolean) => (fast ? 'test/fast' : 'test/default')),
      ...llmOverrides,
    } as unknown as LlmService;
    const ocr = makeOcr();
    return { service: new CvParserService(ocr, llm), llm };
  }

  it('recovers a drifted model shape so the scan SUCCEEDS instead of cv_scan_no_object', async () => {
    const { service, llm } = makeService();

    // Streaming partials stay empty (strict backend) AND `await object` rejects
    // with the raw drifted JSON in `.text` — the exact prod failure.
    (llm.runObjectStreamFast as ReturnType<typeof vi.fn>).mockResolvedValue({
      partialObjectStream: iterableFrom([{}]),
      object: rejectedStreamObject(driftedObjectError()),
      settled: Promise.resolve(),
    });

    const events: { type: string; data: unknown }[] = [];
    for await (const event of service.parseStream('user-1', Buffer.from('img'), 'image/png')) {
      events.push(event);
    }

    // Normalisation recovered the candidate — no fallback LLM call, no error.
    expect(llm.runObjectFast).not.toHaveBeenCalled();
    expect(events.find((e) => e.type === 'error')).toBeUndefined();
    expect(
      events.find((e) => e.data && (e.data as { step?: string }).step === 'finalizing_candidate'),
    ).toBeDefined();

    const done = events.find((e) => e.type === 'done');
    expect(done).toBeDefined();
    const doneData = done!.data as Record<string, unknown>;
    expect(doneData['fullName']).toBe('Jane Doe');
    expect(doneData['positionApplied']).toBe('Full-stack AI Engineer');
    expect(doneData['email']).toBe('jane.doe@example.com');
    expect(doneData['skills']).toEqual(['Node.js', 'TypeScript']);
  });

  it('still emits cv_scan_no_object (safe error) when the raw JSON is empty/unparseable', async () => {
    const { service, llm } = makeService();

    // Object rejects with NO recoverable `.text`, partials empty, and the
    // non-streaming fallback also fails with no recoverable JSON.
    (llm.runObjectStreamFast as ReturnType<typeof vi.fn>).mockResolvedValue({
      partialObjectStream: iterableFrom([{}]),
      object: rejectedStreamObject(new Error('AI_NoObjectGeneratedError: no text at all')),
      settled: Promise.resolve(),
    });
    (llm.runObjectFast as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error('AI_NoObjectGeneratedError: fallback also empty'),
    );

    const events: { type: string; data: unknown }[] = [];
    for await (const event of service.parseStream('user-1', Buffer.from('img'), 'image/png')) {
      events.push(event);
    }

    expect(events.find((e) => e.type === 'done')).toBeUndefined();
    const errorEvent = events.find((e) => e.type === 'error');
    expect(errorEvent).toBeDefined();
    const errorData = errorEvent!.data as Record<string, unknown>;
    expect(errorData['code']).toBe('cv_scan_failed');
    // Raw model text / internal error code must never leak to the client.
    const serialised = JSON.stringify(errorData);
    expect(serialised).not.toContain('cv_scan_no_object');
    expect(serialised).not.toContain('NoObjectGeneratedError');
  });
});
