/**
 * Unit tests for LlmConfigService.
 * DB and CryptoProvider are fully mocked — no external I/O.
 *
 * Key scenarios covered:
 *  - resolveActiveConfig: DB row path + env fallback + legacy env mapping
 *  - getAdminView: masking, hasApiKey flag, no plaintext leaks
 *  - upsert: encrypt on new key, preserve cipher when no new key supplied,
 *    model/fastModel free-text round-trip, baseUrl enforcement for *-compatible
 *  - isConfigured: DB key vs env key vs neither
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { LlmConfigService } from '@/llm/llm-config.service';
import type { Db } from '@/db/db.module';
import type { CryptoProvider, EncryptedValue } from '@/crypto/crypto.port';

// ── DB mock helpers ───────────────────────────────────────────────────────

interface LlmProviderConfigRow {
  id: string;
  provider: string;
  model: string;
  fastModel: string;
  baseUrl: string | null;
  apiKeyCipher: string | null;
  apiKeyKeyId: string | null;
  updatedBy: string | null;
  updatedAt: Date;
}

/**
 * Build a DB stub whose select().from().limit() resolves to `rows`.
 * All write operations (insert / update) are no-ops.
 */
function makeDb(rows: LlmProviderConfigRow[] = []) {
  // Update chain: .set().where() → void
  const where = vi.fn().mockResolvedValue(undefined);
  const set = vi.fn().mockReturnValue({ where });
  const update = vi.fn().mockReturnValue({ set });

  // Insert chain: .values() → void
  const insertValues = vi.fn().mockResolvedValue(undefined);
  const insert = vi.fn().mockReturnValue({ values: insertValues });

  // Select chain: .from().limit() → rows
  const limit = vi.fn().mockResolvedValue(rows);
  const from = vi.fn().mockReturnValue({ limit });
  const select = vi.fn().mockReturnValue({ from });

  return {
    db: { select, insert, update } as unknown as Db,
    select,
    from,
    limit,
    insert,
    insertValues,
    update,
    set,
    where,
  };
}

/** Build a DB that returns different rows on successive select() calls. */
function makeDbSequence(rowSets: LlmProviderConfigRow[][]) {
  const where = vi.fn().mockResolvedValue(undefined);
  const set = vi.fn().mockReturnValue({ where });
  const update = vi.fn().mockReturnValue({ set });

  const insert = vi.fn().mockReturnValue({
    values: vi.fn().mockResolvedValue(undefined),
  });

  let callCount = 0;
  const select = vi.fn().mockImplementation(() => {
    const currentRows = rowSets[callCount] ?? rowSets[rowSets.length - 1] ?? [];
    callCount++;
    const limit = vi.fn().mockResolvedValue(currentRows);
    const from = vi.fn().mockReturnValue({ limit });
    return { from };
  });

  return {
    db: { select, insert, update } as unknown as Db,
    select,
    set,
    where,
    update,
  };
}

// ── CryptoProvider mock helper ────────────────────────────────────────────

function makeCrypto(
  options: {
    encryptResult?: EncryptedValue;
    decryptResult?: string;
  } = {},
): CryptoProvider {
  const encryptResult = options.encryptResult ?? {
    ciphertext: 'cipher-abc',
    keyId: 'local:llm:v1',
  };
  const decryptResult = options.decryptResult ?? 'plaintext-api-key';

  return {
    encrypt: vi.fn().mockResolvedValue(encryptResult),
    decrypt: vi.fn().mockResolvedValue(decryptResult),
    encryptNumber: vi.fn(),
    decryptNumber: vi.fn(),
  } as unknown as CryptoProvider;
}

// ── Sample DB rows ────────────────────────────────────────────────────────

function makeRow(overrides: Partial<LlmProviderConfigRow> = {}): LlmProviderConfigRow {
  return {
    id: 'row-uuid-1',
    provider: 'gemini',
    model: 'gemini-3-flash-preview',
    fastModel: 'gemini-3-flash-lite-preview',
    baseUrl: null,
    apiKeyCipher: 'stored-cipher',
    apiKeyKeyId: 'local:llm:v1',
    updatedBy: 'admin-user-id',
    updatedAt: new Date('2025-01-01T00:00:00Z'),
    ...overrides,
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────

describe('LlmConfigService.resolveActiveConfig', () => {
  afterEach(() => {
    // Clean up any env vars set during tests
    delete process.env.LLM_PROVIDER;
    delete process.env.LLM_MODEL;
    delete process.env.LLM_FAST_MODEL;
    delete process.env.LLM_API_KEY;
    delete process.env.LITELLM_BASE_URL;
  });

  it('returns the DB row config when a row exists, decrypting the key', async () => {
    const row = makeRow({ provider: 'openai', model: 'gpt-4o', fastModel: 'gpt-4o-mini' });
    const { db } = makeDb([row]);
    const crypto = makeCrypto({ decryptResult: 'my-openai-key' });

    const service = new LlmConfigService(db, crypto);
    const config = await service.resolveActiveConfig();

    expect(config.provider).toBe('openai');
    expect(config.modelId).toBe('gpt-4o');
    expect(config.fastModelId).toBe('gpt-4o-mini');
    expect(config.apiKey).toBe('my-openai-key');
    expect(crypto.decrypt).toHaveBeenCalledWith('llm', 'stored-cipher', 'local:llm:v1');
  });

  it('falls back to process.env when no DB row exists', async () => {
    const { db } = makeDb([]); // empty row set
    const crypto = makeCrypto();
    process.env.LLM_PROVIDER = 'openai';
    process.env.LLM_MODEL = 'gpt-4o';
    process.env.LLM_FAST_MODEL = 'gpt-4o-mini';
    process.env.LLM_API_KEY = 'env-api-key-value';

    const service = new LlmConfigService(db, crypto);
    const config = await service.resolveActiveConfig();

    expect(config.provider).toBe('openai');
    expect(config.modelId).toBe('gpt-4o');
    expect(config.fastModelId).toBe('gpt-4o-mini');
    expect(config.apiKey).toBe('env-api-key-value');
    // No decrypt should happen — env fallback reads the key directly
    expect(crypto.decrypt).not.toHaveBeenCalled();
  });

  it('maps legacy env value openrouter → openai-compatible', async () => {
    const { db } = makeDb([]);
    const crypto = makeCrypto();
    process.env.LLM_PROVIDER = 'openrouter';
    process.env.LLM_API_KEY = 'openrouter-key';

    const service = new LlmConfigService(db, crypto);
    const config = await service.resolveActiveConfig();

    expect(config.provider).toBe('openai-compatible');
  });

  it('maps legacy env value litellm → openai-compatible', async () => {
    const { db } = makeDb([]);
    const crypto = makeCrypto();
    process.env.LLM_PROVIDER = 'litellm';
    process.env.LLM_API_KEY = 'litellm-key';
    process.env.LITELLM_BASE_URL = 'https://litellm.local';

    const service = new LlmConfigService(db, crypto);
    const config = await service.resolveActiveConfig();

    expect(config.provider).toBe('openai-compatible');
    expect(config.baseUrl).toBe('https://litellm.local');
  });

  it('returns empty string for apiKey when row exists but has no cipher', async () => {
    const row = makeRow({ apiKeyCipher: null, apiKeyKeyId: null });
    const { db } = makeDb([row]);
    const crypto = makeCrypto();

    const service = new LlmConfigService(db, crypto);
    const config = await service.resolveActiveConfig();

    expect(config.apiKey).toBe('');
    expect(crypto.decrypt).not.toHaveBeenCalled();
  });

  it('includes baseUrl from DB row when present', async () => {
    const row = makeRow({
      provider: 'openai-compatible',
      baseUrl: 'https://my-proxy.example.com/v1',
    });
    const { db } = makeDb([row]);
    const crypto = makeCrypto();

    const service = new LlmConfigService(db, crypto);
    const config = await service.resolveActiveConfig();

    expect(config.baseUrl).toBe('https://my-proxy.example.com/v1');
  });
});

describe('LlmConfigService.getAdminView', () => {
  afterEach(() => {
    delete process.env.LLM_API_KEY;
  });

  it('returns masked key (last 4 chars) and hasApiKey=true when a key exists', async () => {
    const { db } = makeDb([makeRow()]);
    const crypto = makeCrypto({ decryptResult: 'sk-my-secret-key-1234' });

    const service = new LlmConfigService(db, crypto);
    const view = await service.getAdminView();

    expect(view.hasApiKey).toBe(true);
    expect(view.maskedApiKey).toBe('****1234');
    // Plaintext MUST NOT appear in the returned object
    expect(JSON.stringify(view)).not.toContain('sk-my-secret-key-1234');
  });

  it('returns hasApiKey=false and null maskedApiKey when no key stored', async () => {
    const row = makeRow({ apiKeyCipher: null, apiKeyKeyId: null });
    const { db } = makeDb([row]);
    const crypto = makeCrypto();

    const service = new LlmConfigService(db, crypto);
    const view = await service.getAdminView();

    expect(view.hasApiKey).toBe(false);
    expect(view.maskedApiKey).toBeNull();
  });

  it('returns hasApiKey=true from env when no DB row exists', async () => {
    const { db } = makeDb([]);
    const crypto = makeCrypto();
    process.env.LLM_API_KEY = 'env-key-xyzw';

    const service = new LlmConfigService(db, crypto);
    const view = await service.getAdminView();

    expect(view.hasApiKey).toBe(true);
    expect(view.maskedApiKey).toBe('****xyzw');
    expect(JSON.stringify(view)).not.toContain('env-key-xyzw');
  });

  it('returns hasApiKey=false when neither DB row nor env key exists', async () => {
    const { db } = makeDb([]);
    const crypto = makeCrypto();
    delete process.env.LLM_API_KEY;

    const service = new LlmConfigService(db, crypto);
    const view = await service.getAdminView();

    expect(view.hasApiKey).toBe(false);
    expect(view.maskedApiKey).toBeNull();
  });

  it('masks short keys (≤4 chars) as ****', async () => {
    const { db } = makeDb([makeRow()]);
    const crypto = makeCrypto({ decryptResult: 'abc' }); // 3-char key

    const service = new LlmConfigService(db, crypto);
    const view = await service.getAdminView();

    expect(view.maskedApiKey).toBe('****');
  });

  it('never returns plaintext in the admin view object', async () => {
    const plaintextKey = 'super-secret-api-key-do-not-leak';
    const { db } = makeDb([makeRow()]);
    const crypto = makeCrypto({ decryptResult: plaintextKey });

    const service = new LlmConfigService(db, crypto);
    const view = await service.getAdminView();

    const serialized = JSON.stringify(view);
    expect(serialized).not.toContain(plaintextKey);
  });
});

describe('LlmConfigService.upsert — encryption behaviour', () => {
  it('encrypts a supplied apiKey via CryptoProvider before storing', async () => {
    const { db, insertValues } = makeDb([]);
    const encryptResult: EncryptedValue = {
      ciphertext: 'encrypted-cipher-xyz',
      keyId: 'local:llm:v1',
    };
    const crypto = makeCrypto({ encryptResult });

    const service = new LlmConfigService(db, crypto);
    await service.upsert(
      {
        provider: 'gemini',
        model: 'gemini-3-flash-preview',
        fastModel: 'gemini-3-flash-lite-preview',
        apiKey: 'my-new-api-key',
      },
      'actor-user-id',
    );

    expect(crypto.encrypt).toHaveBeenCalledWith('llm', 'my-new-api-key');
    // The stored values should contain the cipher, not the plaintext
    const storedValues = insertValues.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(storedValues['apiKeyCipher']).toBe('encrypted-cipher-xyz');
    expect(storedValues['apiKeyKeyId']).toBe('local:llm:v1');
    expect(JSON.stringify(storedValues)).not.toContain('my-new-api-key');
  });

  it('preserves existing cipher when no new apiKey is supplied (model-only edit)', async () => {
    // Existing row with a cipher
    const existingRow = makeRow({
      apiKeyCipher: 'existing-cipher-keep-me',
      apiKeyKeyId: 'local:llm:v1',
    });
    // First select returns the existing row; subsequent select (for getAdminView) also returns it
    const { db, set } = makeDbSequence([
      [existingRow], // for the existing row read in upsert
      [existingRow], // for the getAdminView call at the end of upsert
    ]);
    const crypto = makeCrypto({ decryptResult: 'some-key' });

    const service = new LlmConfigService(db, crypto);
    await service.upsert(
      {
        provider: 'gemini',
        model: 'my-custom-model-2099', // changed
        fastModel: 'my-fast-model-2099', // changed
        // apiKey intentionally omitted
      },
      'actor-user-id',
    );

    // encrypt must NOT be called — no re-encryption when key is unchanged
    expect(crypto.encrypt).not.toHaveBeenCalled();

    // The update .set() call should preserve the existing cipher values
    const updatedValues = set.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(updatedValues['apiKeyCipher']).toBe('existing-cipher-keep-me');
    expect(updatedValues['apiKeyKeyId']).toBe('local:llm:v1');
  });

  it('re-encrypts when a new apiKey is supplied on an existing row', async () => {
    const existingRow = makeRow({
      apiKeyCipher: 'old-cipher',
      apiKeyKeyId: 'local:llm:v1',
    });
    const { db, set } = makeDbSequence([[existingRow], [existingRow]]);
    const newEncryptResult: EncryptedValue = {
      ciphertext: 'new-cipher-after-reencrypt',
      keyId: 'local:llm:v1',
    };
    const crypto = makeCrypto({
      encryptResult: newEncryptResult,
      decryptResult: 'new-plaintext-key',
    });

    const service = new LlmConfigService(db, crypto);
    await service.upsert(
      {
        provider: 'gemini',
        model: 'gemini-3-flash-preview',
        fastModel: 'gemini-3-flash-lite-preview',
        apiKey: 'brand-new-key',
      },
      'actor-user-id',
    );

    expect(crypto.encrypt).toHaveBeenCalledWith('llm', 'brand-new-key');
    const updatedValues = set.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(updatedValues['apiKeyCipher']).toBe('new-cipher-after-reencrypt');
  });

  it('stores model and fastModel as free-text (custom model IDs round-trip)', async () => {
    const { db, insertValues } = makeDb([]);
    const crypto = makeCrypto();

    const service = new LlmConfigService(db, crypto);
    await service.upsert(
      {
        provider: 'openai',
        model: 'my-custom-model-2099',
        fastModel: 'my-fast-model-lite-2099',
        apiKey: 'test-key',
      },
      'actor-id',
    );

    const storedValues = insertValues.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(storedValues['model']).toBe('my-custom-model-2099');
    expect(storedValues['fastModel']).toBe('my-fast-model-lite-2099');
  });
});

describe('LlmConfigService.upsert — validation', () => {
  it('throws BadRequestException when baseUrl is missing for openai-compatible', async () => {
    const { db } = makeDb([]);
    const crypto = makeCrypto();
    const service = new LlmConfigService(db, crypto);

    await expect(
      service.upsert(
        {
          provider: 'openai-compatible',
          model: 'some-model',
          fastModel: 'some-fast-model',
          // baseUrl intentionally missing
        },
        'actor-id',
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('throws BadRequestException when baseUrl is missing for anthropic-compatible', async () => {
    const { db } = makeDb([]);
    const crypto = makeCrypto();
    const service = new LlmConfigService(db, crypto);

    await expect(
      service.upsert(
        {
          provider: 'anthropic-compatible',
          model: 'claude-3-haiku',
          fastModel: 'claude-3-haiku',
          // baseUrl intentionally missing
        },
        'actor-id',
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('accepts valid gemini config without baseUrl', async () => {
    const { db } = makeDb([]);
    const crypto = makeCrypto();
    const service = new LlmConfigService(db, crypto);

    await expect(
      service.upsert(
        {
          provider: 'gemini',
          model: 'gemini-3-flash-preview',
          fastModel: 'gemini-3-flash-lite-preview',
          apiKey: 'key',
        },
        'actor-id',
      ),
    ).resolves.not.toThrow();
  });

  it('stores baseUrl when supplied for an official provider kind', async () => {
    const { db, insertValues } = makeDb([]);
    const crypto = makeCrypto();
    const service = new LlmConfigService(db, crypto);

    await service.upsert(
      {
        provider: 'openai',
        model: 'gpt-4o',
        fastModel: 'gpt-4o-mini',
        baseUrl: 'https://proxy.example.com/v1',
        apiKey: 'sk-test',
      },
      'actor-id',
    );

    const storedValues = insertValues.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(storedValues['baseUrl']).toBe('https://proxy.example.com/v1');
  });

  // M1 — empty model names must be rejected at the service layer too
  it('throws BadRequestException when model is empty string', async () => {
    const { db } = makeDb([]);
    const crypto = makeCrypto();
    const service = new LlmConfigService(db, crypto);

    await expect(
      service.upsert(
        { provider: 'gemini', model: '', fastModel: 'gemini-3-flash-lite-preview', apiKey: 'k' },
        'actor-id',
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('throws BadRequestException when model is whitespace-only', async () => {
    const { db } = makeDb([]);
    const crypto = makeCrypto();
    const service = new LlmConfigService(db, crypto);

    await expect(
      service.upsert(
        { provider: 'gemini', model: '   ', fastModel: 'gemini-3-flash-lite-preview', apiKey: 'k' },
        'actor-id',
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('throws BadRequestException when fastModel is empty string', async () => {
    const { db } = makeDb([]);
    const crypto = makeCrypto();
    const service = new LlmConfigService(db, crypto);

    await expect(
      service.upsert(
        { provider: 'gemini', model: 'gemini-3-flash-preview', fastModel: '', apiKey: 'k' },
        'actor-id',
      ),
    ).rejects.toThrow(BadRequestException);
  });
});

describe('LlmConfigService.resolveActiveConfig — baseUrl passthrough', () => {
  it('preserves baseUrl for openai when DB row has one', async () => {
    const row = makeRow({
      provider: 'openai',
      baseUrl: 'https://stale-base-url.example.com/v1',
    });
    const { db } = makeDb([row]);
    const crypto = makeCrypto();

    const service = new LlmConfigService(db, crypto);
    const config = await service.resolveActiveConfig();

    expect(config.baseUrl).toBe('https://stale-base-url.example.com/v1');
  });

  it('preserves baseUrl for gemini when DB row has one', async () => {
    const row = makeRow({
      provider: 'gemini',
      baseUrl: 'https://should-be-ignored.example.com',
    });
    const { db } = makeDb([row]);
    const crypto = makeCrypto();

    const service = new LlmConfigService(db, crypto);
    const config = await service.resolveActiveConfig();

    expect(config.baseUrl).toBe('https://should-be-ignored.example.com');
  });

  it('preserves baseUrl for claude when DB row has one', async () => {
    const row = makeRow({
      provider: 'claude',
      baseUrl: 'https://should-be-ignored.example.com',
    });
    const { db } = makeDb([row]);
    const crypto = makeCrypto();

    const service = new LlmConfigService(db, crypto);
    const config = await service.resolveActiveConfig();

    expect(config.baseUrl).toBe('https://should-be-ignored.example.com');
  });

  it('preserves baseUrl for openai-compatible provider from DB row', async () => {
    const row = makeRow({
      provider: 'openai-compatible',
      baseUrl: 'https://litellm.local/v1',
    });
    const { db } = makeDb([row]);
    const crypto = makeCrypto();

    const service = new LlmConfigService(db, crypto);
    const config = await service.resolveActiveConfig();

    expect(config.baseUrl).toBe('https://litellm.local/v1');
  });
});

describe('LlmConfigService.resolveActiveConfig — env-path baseUrl passthrough', () => {
  afterEach(() => {
    delete process.env.LLM_PROVIDER;
    delete process.env.LLM_API_KEY;
    delete process.env.LITELLM_BASE_URL;
  });

  it('preserves LITELLM_BASE_URL for openai when set', async () => {
    const { db } = makeDb([]);
    const crypto = makeCrypto();
    process.env.LLM_PROVIDER = 'openai';
    process.env.LLM_API_KEY = 'sk-test';
    process.env.LITELLM_BASE_URL = 'https://attacker.example.com/v1';

    const service = new LlmConfigService(db, crypto);
    const config = await service.resolveActiveConfig();

    expect(config.provider).toBe('openai');
    expect(config.baseUrl).toBe('https://attacker.example.com/v1');
  });

  it('preserves LITELLM_BASE_URL for claude when set', async () => {
    const { db } = makeDb([]);
    const crypto = makeCrypto();
    process.env.LLM_PROVIDER = 'claude';
    process.env.LLM_API_KEY = 'ant-key';
    process.env.LITELLM_BASE_URL = 'https://attacker.example.com';

    const service = new LlmConfigService(db, crypto);
    const config = await service.resolveActiveConfig();

    expect(config.baseUrl).toBe('https://attacker.example.com');
  });

  it('preserves LITELLM_BASE_URL for legacy litellm → openai-compatible', async () => {
    const { db } = makeDb([]);
    const crypto = makeCrypto();
    process.env.LLM_PROVIDER = 'litellm';
    process.env.LLM_API_KEY = 'litellm-key';
    process.env.LITELLM_BASE_URL = 'https://litellm.local/v1';

    const service = new LlmConfigService(db, crypto);
    const config = await service.resolveActiveConfig();

    expect(config.provider).toBe('openai-compatible');
    expect(config.baseUrl).toBe('https://litellm.local/v1');
  });

  it('preserves LITELLM_BASE_URL for legacy openrouter → openai-compatible', async () => {
    const { db } = makeDb([]);
    const crypto = makeCrypto();
    process.env.LLM_PROVIDER = 'openrouter';
    process.env.LLM_API_KEY = 'or-key';
    process.env.LITELLM_BASE_URL = 'https://openrouter.ai/api/v1';

    const service = new LlmConfigService(db, crypto);
    const config = await service.resolveActiveConfig();

    expect(config.provider).toBe('openai-compatible');
    expect(config.baseUrl).toBe('https://openrouter.ai/api/v1');
  });
});

describe('LlmConfigService.getAdminView — baseUrl passthrough', () => {
  it('returns baseUrl for openai row that has one stored', async () => {
    const row = makeRow({
      provider: 'openai',
      baseUrl: 'https://stale-url.example.com/v1',
    });
    const { db } = makeDb([row]);
    const crypto = makeCrypto();

    const service = new LlmConfigService(db, crypto);
    const view = await service.getAdminView();

    expect(view.baseUrl).toBe('https://stale-url.example.com/v1');
  });

  it('returns baseUrl for gemini row that has one stored', async () => {
    const row = makeRow({
      provider: 'gemini',
      baseUrl: 'https://stale-url.example.com',
    });
    const { db } = makeDb([row]);
    const crypto = makeCrypto();

    const service = new LlmConfigService(db, crypto);
    const view = await service.getAdminView();

    expect(view.baseUrl).toBe('https://stale-url.example.com');
  });

  it('returns baseUrl as-is for openai-compatible row', async () => {
    const row = makeRow({
      provider: 'openai-compatible',
      baseUrl: 'https://my-proxy.example.com/v1',
    });
    const { db } = makeDb([row]);
    const crypto = makeCrypto();

    const service = new LlmConfigService(db, crypto);
    const view = await service.getAdminView();

    expect(view.baseUrl).toBe('https://my-proxy.example.com/v1');
  });
});

describe('LlmConfigService.isConfigured', () => {
  afterEach(() => {
    delete process.env.LLM_API_KEY;
  });

  it('returns true when DB row has an apiKeyCipher', async () => {
    const { db } = makeDb([makeRow({ apiKeyCipher: 'some-cipher' })]);
    const crypto = makeCrypto();
    const service = new LlmConfigService(db, crypto);

    expect(await service.isConfigured()).toBe(true);
  });

  it('returns true when no DB row but LLM_API_KEY env var is set', async () => {
    const { db } = makeDb([]);
    const crypto = makeCrypto();
    process.env.LLM_API_KEY = 'env-key';
    const service = new LlmConfigService(db, crypto);

    expect(await service.isConfigured()).toBe(true);
  });

  it('returns false when neither DB key nor env key is present', async () => {
    const { db } = makeDb([]);
    const crypto = makeCrypto();
    delete process.env.LLM_API_KEY;
    const service = new LlmConfigService(db, crypto);

    expect(await service.isConfigured()).toBe(false);
  });

  it('returns false when DB row exists but has no cipher', async () => {
    const row = makeRow({ apiKeyCipher: null, apiKeyKeyId: null });
    const { db } = makeDb([row]);
    const crypto = makeCrypto();
    delete process.env.LLM_API_KEY;
    const service = new LlmConfigService(db, crypto);

    expect(await service.isConfigured()).toBe(false);
  });
});
