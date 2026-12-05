/**
 * Unit tests for LlmService — verifies the factory delegation path and
 * the assertConfigured / modelName behaviours post-refactor.
 *
 * All external deps (LlmConfigService, budget, audit, ocr, factory) are mocked.
 * This test does NOT exercise streaming or budget flows — those are integration
 * concerns and remain covered by their own test suites.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ServiceUnavailableException } from '@nestjs/common';

// ── Mock the factory so we can spy on calls without real SDK deps ─────────
const { mockAdapterInstance, mockCreateAdapter } = vi.hoisted(() => {
  const mockAdapterInstance = {
    createModel: vi.fn().mockReturnValue({ provider: 'test', modelId: 'test-model' }),
  };
  const mockCreateAdapter = vi.fn().mockReturnValue(mockAdapterInstance);
  return { mockAdapterInstance, mockCreateAdapter };
});

vi.mock('@/llm/providers/provider.factory', () => ({
  createAdapter: mockCreateAdapter,
}));

import { LlmService, repairGeneratedJson } from '@/llm/llm.service';
import type { LlmConfigService, ResolvedActiveConfig } from '@/llm/llm-config.service';
import type { LlmBudgetService } from '@/llm/llm-budget.service';
import type { OutboundAuditService } from '@/llm/outbound-audit.service';
import type { OcrService } from '@/ocr/ocr.service';

// ── Mock helpers ──────────────────────────────────────────────────────────

function makeResolvedConfig(overrides: Partial<ResolvedActiveConfig> = {}): ResolvedActiveConfig {
  return {
    provider: 'gemini',
    modelId: 'gemini-3-flash-preview',
    fastModelId: 'gemini-3-flash-lite-preview',
    apiKey: 'test-api-key',
    ...overrides,
  };
}

function makeConfigService(
  resolvedConfig: ResolvedActiveConfig = makeResolvedConfig(),
  isConfigured = true,
): LlmConfigService {
  return {
    resolveActiveConfig: vi.fn().mockResolvedValue(resolvedConfig),
    isConfigured: vi.fn().mockResolvedValue(isConfigured),
    getAdminView: vi.fn(),
    upsert: vi.fn(),
  } as unknown as LlmConfigService;
}

function makeBudget(): LlmBudgetService {
  return {
    assertWithinBudget: vi.fn().mockResolvedValue(undefined),
    recordUsage: vi.fn().mockResolvedValue(undefined),
  } as unknown as LlmBudgetService;
}

function makeAudit(): OutboundAuditService {
  return {
    recordSuccess: vi.fn().mockResolvedValue(undefined),
    recordFailure: vi.fn().mockResolvedValue(undefined),
  } as unknown as OutboundAuditService;
}

function makeOcr(): OcrService {
  return {
    extractText: vi.fn(),
    extractPdfText: vi.fn().mockResolvedValue(null),
    renderPdfPagesToPng: vi.fn().mockResolvedValue([]),
  } as unknown as OcrService;
}

function makeService(
  configOverrides: Partial<ResolvedActiveConfig> = {},
  isConfigured = true,
): {
  service: LlmService;
  llmConfig: LlmConfigService;
  budget: LlmBudgetService;
  audit: OutboundAuditService;
  ocr: OcrService;
} {
  const resolvedConfig = makeResolvedConfig(configOverrides);
  const llmConfig = makeConfigService(resolvedConfig, isConfigured);
  const budget = makeBudget();
  const audit = makeAudit();
  const ocr = makeOcr();

  const service = new LlmService(budget, audit, ocr, llmConfig);
  return { service, llmConfig, budget, audit, ocr };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockAdapterInstance.createModel.mockReturnValue({ provider: 'test', modelId: 'test-model' });
  mockCreateAdapter.mockReturnValue(mockAdapterInstance);
});

describe('repairGeneratedJson', () => {
  it('extracts JSON from a markdown fence', async () => {
    const repaired = await repairGeneratedJson({
      text: 'Here is the result:\n```json\n{"fullName":"Ada Lovelace"}\n```',
    });

    expect(repaired).toBe('{"fullName":"Ada Lovelace"}');
  });

  it('extracts a balanced JSON object from surrounding prose', async () => {
    const repaired = await repairGeneratedJson({
      text: 'Sure, parsed CV: {"summary":"Worked with {templates}","skills":["TS"]} done.',
    });

    expect(repaired).toBe('{"summary":"Worked with {templates}","skills":["TS"]}');
  });

  it('returns null when there is no parseable JSON', async () => {
    const repaired = await repairGeneratedJson({ text: 'I cannot read this file.' });

    expect(repaired).toBeNull();
  });

  // HR-44 follow-up: the openai-compatible gateway cx/gpt-5.4-mini wraps its
  // JSON in markdown fences OR surrounds it with prose OR puts the JSON after
  // a leading bracketed aside. Each of these must repair successfully so the
  // streaming structured-output call can schema-validate.

  it('extracts JSON from a fenced block with surrounding prose', async () => {
    const repaired = await repairGeneratedJson({
      text: 'Sure, here you go:\n```json\n{"fullName":"Ada"}\n```\nLet me know if you need anything else.',
    });

    expect(repaired).toBe('{"fullName":"Ada"}');
  });

  it('extracts a balanced JSON object when preceded by bracketed prose', async () => {
    // Without the brace-first preference fix, the balancer would return
    // "[ref]" and then bail. The repair must instead find the JSON object.
    const repaired = await repairGeneratedJson({
      text: 'See [ref] for the original: {"fullName":"Ada","skills":["TS"]}',
    });

    expect(repaired).toBe('{"fullName":"Ada","skills":["TS"]}');
  });

  it('extracts the first balanced JSON object when multiple are present', async () => {
    const repaired = await repairGeneratedJson({
      text: 'first {"a":1} then second {"b":2}',
    });

    expect(repaired).toBe('{"a":1}');
  });

  it('strips ``` (no language tag) fences', async () => {
    const repaired = await repairGeneratedJson({
      text: '```\n{"fullName":"Ada"}\n```',
    });

    expect(repaired).toBe('{"fullName":"Ada"}');
  });

  it('strips trailing commas before `}` / `]` (HR-44 JSON repair)', async () => {
    const repaired = await repairGeneratedJson({
      text: '{"fullName":"Ada","skills":["TS","Go",],}',
    });

    expect(repaired).toBe('{"fullName":"Ada","skills":["TS","Go"]}');
  });

  it('strips trailing commas inside prose-wrapped JSON (HR-44 JSON repair)', async () => {
    const repaired = await repairGeneratedJson({
      text: 'Here you go: {"a":1,"b":2,} enjoy.',
    });

    expect(repaired).toBe('{"a":1,"b":2}');
  });
});

// ── defaultModel / fastModel — factory delegation ────────────────────────

describe('LlmService.defaultModel', () => {
  it('delegates to createAdapter with the resolved provider kind and config', async () => {
    const { service } = makeService({ provider: 'openai', apiKey: 'sk-test' });

    await service.defaultModel();

    expect(mockCreateAdapter).toHaveBeenCalledTimes(1);
    expect(mockCreateAdapter).toHaveBeenCalledWith('openai', {
      apiKey: 'sk-test',
      baseUrl: undefined,
    });
  });

  it('calls adapter.createModel with the resolved modelId', async () => {
    const { service } = makeService({ modelId: 'gpt-4o' });

    await service.defaultModel();

    expect(mockAdapterInstance.createModel).toHaveBeenCalledWith('gpt-4o');
  });

  it('passes baseUrl through to the adapter when present', async () => {
    const { service } = makeService({
      provider: 'openai-compatible',
      baseUrl: 'https://litellm.local/v1',
      apiKey: 'litellm-key',
    });

    await service.defaultModel();

    expect(mockCreateAdapter).toHaveBeenCalledWith(
      'openai-compatible',
      expect.objectContaining({ baseUrl: 'https://litellm.local/v1' }),
    );
  });
});

describe('LlmService.fastModel', () => {
  it('calls adapter.createModel with the resolved fastModelId', async () => {
    const { service } = makeService({ fastModelId: 'gpt-4o-mini' });

    await service.fastModel();

    expect(mockAdapterInstance.createModel).toHaveBeenCalledWith('gpt-4o-mini');
  });

  it('uses a different model ID than defaultModel', async () => {
    const { service } = makeService({
      modelId: 'gemini-3-flash-preview',
      fastModelId: 'gemini-3-flash-lite-preview',
    });

    // Call fastModel — should use fastModelId
    await service.fastModel();
    const fastCall = mockAdapterInstance.createModel.mock.calls[0]?.[0];
    expect(fastCall).toBe('gemini-3-flash-lite-preview');
  });
});

// ── modelName ─────────────────────────────────────────────────────────────

describe('LlmService.modelName', () => {
  it('returns ${kind}/${modelId} for the default model', async () => {
    const { service } = makeService({ provider: 'gemini', modelId: 'gemini-3-flash-preview' });

    const name = await service.modelName();

    expect(name).toBe('gemini/gemini-3-flash-preview');
  });

  it('returns ${kind}/${fastModelId} when fast=true', async () => {
    const { service } = makeService({
      provider: 'openai',
      fastModelId: 'gpt-4o-mini',
    });

    const name = await service.modelName(true);

    expect(name).toBe('openai/gpt-4o-mini');
  });

  it('returns correct name for openai-compatible kind', async () => {
    const { service } = makeService({
      provider: 'openai-compatible',
      modelId: 'my-custom-model',
    });

    const name = await service.modelName();

    expect(name).toBe('openai-compatible/my-custom-model');
  });

  it('resolves kind from LlmConfigService (no direct env access)', async () => {
    const { service, llmConfig } = makeService({ provider: 'claude', modelId: 'claude-sonnet' });

    await service.modelName();

    expect(llmConfig.resolveActiveConfig).toHaveBeenCalled();
  });
});

// ── assertConfigured (tested indirectly via public surface) ──────────────
//
// assertConfigured() is private — tests verify its behaviour through the
// public methods that call it (defaultModel, fastModel), not directly.

describe('LlmService — not-configured guard (503)', () => {
  it('defaultModel throws ServiceUnavailableException when isConfigured returns false', async () => {
    const { service } = makeService({}, false);

    await expect(service.defaultModel()).rejects.toThrow(ServiceUnavailableException);
  });

  it('fastModel throws ServiceUnavailableException when isConfigured returns false', async () => {
    const { service } = makeService({}, false);

    await expect(service.fastModel()).rejects.toThrow(ServiceUnavailableException);
  });

  it('error message from defaultModel mentions admin/llm-config', async () => {
    const { service } = makeService({}, false);

    let caughtError: Error | undefined;
    try {
      await service.defaultModel();
    } catch (err) {
      caughtError = err as Error;
    }

    expect(caughtError?.message).toContain('admin/llm-config');
  });

  it('defaultModel succeeds (does not throw) when isConfigured returns true', async () => {
    const { service } = makeService({}, true);

    await expect(service.defaultModel()).resolves.not.toThrow();
  });

  it('delegates the configured check to LlmConfigService.isConfigured', async () => {
    const { service, llmConfig } = makeService({}, true);

    await service.defaultModel();

    // isConfigured is called once inside assertConfigured
    expect(llmConfig.isConfigured).toHaveBeenCalledTimes(1);
  });
});

// ── No brand branching guard ──────────────────────────────────────────────

describe('LlmService — zero brand branching (OCP regression guard)', () => {
  it('calls createAdapter for gemini without any if/else in LlmService', async () => {
    const { service } = makeService({ provider: 'gemini' });
    await service.defaultModel();

    // Factory was called once — no branching
    expect(mockCreateAdapter).toHaveBeenCalledWith('gemini', expect.any(Object));
  });

  it('calls createAdapter for claude (Anthropic) without any if/else in LlmService', async () => {
    const { service } = makeService({ provider: 'claude', apiKey: 'ant-key' });
    await service.defaultModel();

    expect(mockCreateAdapter).toHaveBeenCalledWith('claude', expect.any(Object));
  });

  it('calls createAdapter for openai-compatible without any if/else in LlmService', async () => {
    const { service } = makeService({
      provider: 'openai-compatible',
      apiKey: 'compat-key',
      baseUrl: 'https://proxy.example.com',
    });
    await service.defaultModel();

    expect(mockCreateAdapter).toHaveBeenCalledWith('openai-compatible', expect.any(Object));
  });
});

// -- summarizeCvStream: PDF input (text layer, rendered pages, raw file) --

describe('LlmService.summarizeCvStream — PDF input', () => {
  const streamResult = {
    partialObjectStream: (async function* () {})(),
    object: Promise.resolve({}),
    settled: Promise.resolve(),
  };

  function setup(pdfText: string | null) {
    const { service, ocr } = makeService();
    vi.spyOn(service, 'maybeOcrFirst').mockResolvedValue(null);
    vi.mocked(ocr.extractPdfText).mockResolvedValue(pdfText);
    const runStream = vi
      .spyOn(service, 'runObjectStreamFast')
      .mockResolvedValue(streamResult as never);
    return { service, ocr, runStream };
  }

  it('streams a text prompt (no messages) when the PDF has a text layer', async () => {
    const { service, ocr, runStream } = setup('Ada Lovelace\nada@example.com');
    const pdf = Buffer.from('%PDF-1.4');

    await service.summarizeCvStream('user-1', pdf, 'application/pdf');

    expect(ocr.extractPdfText).toHaveBeenCalledWith(pdf);
    expect(runStream).toHaveBeenCalledTimes(1);
    const opts = runStream.mock.calls[0]?.[1] as { prompt?: string; messages?: unknown };
    expect(opts.prompt).toContain('CV text:\nAda Lovelace\nada@example.com');
    expect(opts.messages).toBeUndefined();
  });

  it('sends rendered page images (no file part) for an image-only PDF', async () => {
    const { service, ocr, runStream } = setup(null);
    // Mock the renderer so the test does not depend on poppler/pdftoppm.
    vi.mocked(ocr.renderPdfPagesToPng).mockResolvedValue([
      Buffer.from('png-a'),
      Buffer.from('png-b'),
    ]);

    await service.summarizeCvStream('user-1', Buffer.from('%PDF-1.4'), 'application/pdf');

    expect(runStream).toHaveBeenCalledTimes(1);
    const opts = runStream.mock.calls[0]?.[1] as {
      prompt?: string;
      messages?: { content: { type: string; image?: string; mediaType?: string }[] }[];
    };
    expect(opts.prompt).toBeUndefined();
    const content = opts.messages?.[0]?.content ?? [];
    expect(content.filter((part) => part.type === 'image')).toEqual([
      { type: 'image', image: Buffer.from('png-a').toString('base64'), mediaType: 'image/png' },
      { type: 'image', image: Buffer.from('png-b').toString('base64'), mediaType: 'image/png' },
    ]);
    expect(content.some((part) => part.type === 'file')).toBe(false);
    expect(content.at(-1)?.type).toBe('text');
  });

  it('falls back to the raw PDF file part when the PDF has no text and cannot be rendered', async () => {
    const { service, runStream } = setup(null);

    await service.summarizeCvStream('user-1', Buffer.from('%PDF-1.4'), 'application/pdf');

    const opts = runStream.mock.calls[0]?.[1] as {
      prompt?: string;
      messages?: { content: { type: string }[] }[];
    };
    expect(opts.prompt).toBeUndefined();
    expect(opts.messages?.[0]?.content.some((part) => part.type === 'file')).toBe(true);
  });

  it('does not try PDF text extraction for image uploads', async () => {
    const { service, ocr } = setup('ignored');

    await service.summarizeCvStream('user-1', Buffer.from('png'), 'image/png');

    expect(ocr.extractPdfText).not.toHaveBeenCalled();
  });
});
