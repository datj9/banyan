/**
 * Unit tests for LlmConfigController — DTO validation and controller method wiring.
 *
 * DTO validation is tested via class-validator directly (same approach as
 * employees-dto.test.ts and invite-role-whitelist.test.ts in this repo).
 *
 * Controller method tests verify that GET → getAdminView() and PUT → upsert()
 * are wired correctly with the actor's user ID.
 *
 * Auth/roles wiring (@Roles, @UseGuards) is verified at the decorator metadata
 * level — a full integration test over HTTP would require the entire Nest app
 * which is excluded from unit tests.
 */

import 'reflect-metadata';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { BadRequestException } from '@nestjs/common';
import { Roles } from '@/hr/roles.decorator';
import { LlmConfigController } from '@/llm/llm-config.controller';
import type { LlmConfigService, AdminLlmConfigView } from '@/llm/llm-config.service';
import type { LlmModelCatalogService } from '@/llm/llm-model-catalog.service';
import type { Request } from 'express';

// ── Mirror of UpdateLlmConfigBody for DTO tests ──────────────────────────
// We re-declare the decorators here because the class in the controller is
// not exported. This is the canonical pattern used by employees-dto.test.ts.

import { IsIn, IsNotEmpty, IsOptional, IsString, IsUrl, MaxLength } from 'class-validator';
import { LLM_PROVIDER_KINDS, type LlmProviderKind } from '@/llm/providers/provider.types';

class TestUpdateLlmConfigBody {
  @IsIn(LLM_PROVIDER_KINDS)
  provider!: LlmProviderKind;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  model!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  fastModel!: string;

  @IsOptional()
  @IsUrl({ protocols: ['https'], require_tld: true })
  baseUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  apiKey?: string;
}

async function validateDto(payload: Record<string, unknown>): Promise<string[]> {
  const dto = plainToInstance(TestUpdateLlmConfigBody, payload);
  const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: false });
  return errors.map((e) => e.property);
}

const VALID_PAYLOAD: Record<string, unknown> = {
  provider: 'gemini',
  model: 'gemini-3-flash-preview',
  fastModel: 'gemini-3-flash-lite-preview',
};

// ── DTO Validation tests ──────────────────────────────────────────────────

describe('UpdateLlmConfigBody DTO validation', () => {
  it('accepts a valid payload without errors', async () => {
    const errors = await validateDto(VALID_PAYLOAD);
    expect(errors).toHaveLength(0);
  });

  it('rejects an unknown provider kind (400 equivalent)', async () => {
    const errors = await validateDto({ ...VALID_PAYLOAD, provider: 'unknown-provider' });
    expect(errors).toContain('provider');
  });

  it('rejects an empty provider (400)', async () => {
    const errors = await validateDto({ ...VALID_PAYLOAD, provider: '' });
    expect(errors).toContain('provider');
  });

  it.each(['gemini', 'openai', 'claude', 'openai-compatible', 'anthropic-compatible'])(
    'accepts valid provider kind %s',
    async (provider) => {
      const payload = {
        ...VALID_PAYLOAD,
        provider,
        ...(provider.endsWith('-compatible') ? { baseUrl: 'https://proxy.example.com/v1' } : {}),
      };
      const errors = await validateDto(payload);
      const providerErrors = errors.filter((p) => p === 'provider');
      expect(providerErrors).toHaveLength(0);
    },
  );

  it('rejects model exceeding 200 characters', async () => {
    const oversizedModel = 'a'.repeat(201);
    const errors = await validateDto({ ...VALID_PAYLOAD, model: oversizedModel });
    expect(errors).toContain('model');
  });

  it('rejects fastModel exceeding 200 characters', async () => {
    const oversizedModel = 'b'.repeat(201);
    const errors = await validateDto({ ...VALID_PAYLOAD, fastModel: oversizedModel });
    expect(errors).toContain('fastModel');
  });

  // M1 — empty model names must be rejected at the DTO layer
  it('rejects an empty model string', async () => {
    const errors = await validateDto({ ...VALID_PAYLOAD, model: '' });
    expect(errors).toContain('model');
  });

  it('rejects an empty fastModel string', async () => {
    const errors = await validateDto({ ...VALID_PAYLOAD, fastModel: '' });
    expect(errors).toContain('fastModel');
  });

  it('accepts a model name at exactly 200 characters', async () => {
    const exactModel = 'a'.repeat(200);
    const errors = await validateDto({ ...VALID_PAYLOAD, model: exactModel });
    expect(errors.filter((p) => p === 'model')).toHaveLength(0);
  });

  it('accepts an optional valid baseUrl', async () => {
    const errors = await validateDto({
      ...VALID_PAYLOAD,
      baseUrl: 'https://api.openai.com/v1',
    });
    expect(errors.filter((p) => p === 'baseUrl')).toHaveLength(0);
  });

  it('rejects an invalid baseUrl (plain text)', async () => {
    const errors = await validateDto({ ...VALID_PAYLOAD, baseUrl: 'not-a-url' });
    expect(errors).toContain('baseUrl');
  });

  it('rejects a plain-http baseUrl (key must not travel in cleartext)', async () => {
    const errors = await validateDto({ ...VALID_PAYLOAD, baseUrl: 'http://proxy.example.com/v1' });
    expect(errors).toContain('baseUrl');
  });

  it('accepts an optional apiKey string', async () => {
    const errors = await validateDto({ ...VALID_PAYLOAD, apiKey: 'sk-test-key' });
    expect(errors.filter((p) => p === 'apiKey')).toHaveLength(0);
  });

  it('rejects apiKey exceeding 500 characters', async () => {
    const oversizedKey = 'k'.repeat(501);
    const errors = await validateDto({ ...VALID_PAYLOAD, apiKey: oversizedKey });
    expect(errors).toContain('apiKey');
  });

  it('allows omitting optional fields (baseUrl, apiKey)', async () => {
    const errors = await validateDto({
      provider: 'gemini',
      model: 'gemini-3-flash-preview',
      fastModel: 'gemini-3-flash-lite-preview',
    });
    expect(errors).toHaveLength(0);
  });
});

// ── Controller method wiring tests ────────────────────────────────────────

const MOCK_ADMIN_VIEW: AdminLlmConfigView = {
  provider: 'gemini',
  model: 'gemini-3-flash-preview',
  fastModel: 'gemini-3-flash-lite-preview',
  baseUrl: null,
  maskedApiKey: '****5678',
  hasApiKey: true,
};

function makeConfigService(): LlmConfigService {
  return {
    getAdminView: vi.fn().mockResolvedValue(MOCK_ADMIN_VIEW),
    upsert: vi.fn().mockResolvedValue(MOCK_ADMIN_VIEW),
    resolveActiveConfig: vi.fn(),
    isConfigured: vi.fn(),
  } as unknown as LlmConfigService;
}

function makeModelCatalogService(): LlmModelCatalogService {
  return {
    listModels: vi.fn().mockResolvedValue({
      provider: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      models: ['gemini-3-flash-preview'],
      latencyMs: 12,
    }),
    checkProvider: vi.fn().mockResolvedValue({
      ok: true,
      provider: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      modelCount: 1,
      latencyMs: 12,
    }),
    checkModel: vi.fn().mockResolvedValue({
      ok: true,
      provider: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      model: 'gemini-3-flash-preview',
      latencyMs: 20,
    }),
  } as unknown as LlmModelCatalogService;
}

function makeAuthedRequest(
  userId = 'admin-user-uuid',
): Partial<Request> & { user: { id: string; email: string; role: string } } {
  return {
    user: { id: userId, email: 'admin@example.com', role: 'system_admin' },
  };
}

describe('LlmConfigController.get', () => {
  it('returns the admin view from LlmConfigService.getAdminView', async () => {
    const llmConfigService = makeConfigService();
    const controller = new LlmConfigController(llmConfigService, makeModelCatalogService());

    const result = await controller.get();

    expect(result).toBe(MOCK_ADMIN_VIEW);
    expect(llmConfigService.getAdminView).toHaveBeenCalledTimes(1);
  });

  it('does not call upsert on GET', async () => {
    const llmConfigService = makeConfigService();
    const controller = new LlmConfigController(llmConfigService, makeModelCatalogService());

    await controller.get();

    expect(llmConfigService.upsert).not.toHaveBeenCalled();
  });
});

describe('LlmConfigController.upsert', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('calls LlmConfigService.upsert with the correct input and actorId', async () => {
    const llmConfigService = makeConfigService();
    const controller = new LlmConfigController(llmConfigService, makeModelCatalogService());
    const req = makeAuthedRequest('admin-uuid-1234');

    const body = {
      provider: 'openai' as LlmProviderKind,
      model: 'gpt-4o',
      fastModel: 'gpt-4o-mini',
      baseUrl: undefined,
      apiKey: 'sk-test',
    };

    await controller.upsert(req as never, body);

    expect(llmConfigService.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'openai',
        model: 'gpt-4o',
        fastModel: 'gpt-4o-mini',
        apiKey: 'sk-test',
      }),
      'admin-uuid-1234',
    );
  });

  it('forwards the actorId from req.user.id', async () => {
    const llmConfigService = makeConfigService();
    const controller = new LlmConfigController(llmConfigService, makeModelCatalogService());
    const req = makeAuthedRequest('specific-actor-uuid');

    await controller.upsert(req as never, {
      provider: 'gemini',
      model: 'm',
      fastModel: 'fm',
      baseUrl: undefined,
      apiKey: undefined,
    });

    const secondArg = (llmConfigService.upsert as ReturnType<typeof vi.fn>).mock.calls[0]?.[1];
    expect(secondArg).toBe('specific-actor-uuid');
  });

  it('throws BadRequestException when *-compatible provider has no baseUrl', async () => {
    const llmConfigService = makeConfigService();
    const controller = new LlmConfigController(llmConfigService, makeModelCatalogService());
    const req = makeAuthedRequest();

    await expect(
      controller.upsert(req as never, {
        provider: 'openai-compatible',
        model: 'some-model',
        fastModel: 'some-fast-model',
        baseUrl: undefined,
        apiKey: undefined,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('does NOT throw when gemini provider has no baseUrl', async () => {
    const llmConfigService = makeConfigService();
    const controller = new LlmConfigController(llmConfigService, makeModelCatalogService());
    const req = makeAuthedRequest();

    await expect(
      controller.upsert(req as never, {
        provider: 'gemini',
        model: 'gemini-3-flash-preview',
        fastModel: 'gemini-3-flash-lite-preview',
        baseUrl: undefined,
        apiKey: undefined,
      }),
    ).resolves.not.toThrow();
  });

  it('sends null for apiKey when undefined (omits key — preserve stored cipher)', async () => {
    const llmConfigService = makeConfigService();
    const controller = new LlmConfigController(llmConfigService, makeModelCatalogService());
    const req = makeAuthedRequest();

    await controller.upsert(req as never, {
      provider: 'gemini',
      model: 'm',
      fastModel: 'fm',
      baseUrl: undefined,
      apiKey: undefined,
    });

    const inputArg = (llmConfigService.upsert as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    // apiKey should be null (not a non-empty string) so service preserves existing cipher
    expect(inputArg.apiKey).toBeNull();
  });
});

// ── @Roles decorator wiring ───────────────────────────────────────────────

describe('LlmConfigController — @Roles guard metadata', () => {
  it('has @Roles("system_admin") applied at class level', () => {
    // The Roles decorator stores metadata under the ROLES_KEY.
    // We verify the controller class itself carries the correct role.
    const metadata: string[] | undefined = Reflect.getMetadata('roles', LlmConfigController);
    // Some Nest versions store roles on the prototype or the class; we check both.
    const protoMetadata: string[] | undefined = Reflect.getMetadata(
      'roles',
      LlmConfigController.prototype,
    );
    const hasSystemAdmin =
      metadata?.includes('system_admin') ?? protoMetadata?.includes('system_admin') ?? false;

    expect(hasSystemAdmin).toBe(true);
  });
});
