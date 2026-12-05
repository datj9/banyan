import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { llmProviderConfig } from '@/db/schema';
import { CRYPTO_PROVIDER, type CryptoProvider } from '@/crypto/crypto.port';
import {
  COMPATIBLE_KINDS,
  LLM_PROVIDER_KINDS,
  type LlmProviderKind,
} from './providers/provider.types';

/** Legacy env provider values that map to openai-compatible. */
const LEGACY_OPENAI_COMPATIBLE = new Set(['openrouter', 'litellm']);

export interface ResolvedActiveConfig {
  provider: LlmProviderKind;
  modelId: string;
  fastModelId: string;
  apiKey: string;
  baseUrl?: string;
}

export interface AdminLlmConfigView {
  provider: LlmProviderKind;
  model: string;
  fastModel: string;
  baseUrl: string | null;
  maskedApiKey: string | null;
  hasApiKey: boolean;
}

export interface UpsertLlmConfigInput {
  provider: LlmProviderKind;
  model: string;
  fastModel: string;
  baseUrl?: string | null;
  apiKey?: string | null;
}

function maskApiKey(plaintext: string): string {
  if (plaintext.length <= 4) return '****';
  return `****${plaintext.slice(-4)}`;
}

@Injectable()
export class LlmConfigService {
  private readonly logger = new Logger(LlmConfigService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CRYPTO_PROVIDER) private readonly crypto: CryptoProvider,
  ) {}

  /**
   * Resolve the active LLM configuration. Reads the single DB row and decrypts
   * the API key. If no row exists, falls back to environment variables so
   * existing deploys keep working unchanged.
   */
  async resolveActiveConfig(): Promise<ResolvedActiveConfig> {
    const [row] = await this.db.select().from(llmProviderConfig).limit(1);

    if (row) {
      // M1 — validate the stored provider is a known kind before using it.
      if (!LLM_PROVIDER_KINDS.includes(row.provider as LlmProviderKind)) {
        throw new ServiceUnavailableException(
          `Unknown LLM provider kind '${row.provider}' stored in config — reset via admin/llm-config.`,
        );
      }

      const provider = row.provider as LlmProviderKind;
      const apiKey =
        row.apiKeyCipher && row.apiKeyKeyId
          ? await this.crypto.decrypt('llm', row.apiKeyCipher, row.apiKeyKeyId)
          : '';

      return {
        provider,
        modelId: row.model,
        fastModelId: row.fastModel,
        apiKey,
        baseUrl: row.baseUrl ?? undefined,
      };
    }

    return this.resolveFromEnv();
  }

  /**
   * Return a safe admin view of the current config.
   * The API key is NEVER returned in plaintext — only a masked version + boolean.
   */
  async getAdminView(): Promise<AdminLlmConfigView> {
    const [row] = await this.db.select().from(llmProviderConfig).limit(1);

    if (row) {
      let maskedApiKey: string | null = null;
      if (row.apiKeyCipher && row.apiKeyKeyId) {
        try {
          const plaintext = await this.crypto.decrypt('llm', row.apiKeyCipher, row.apiKeyKeyId);
          maskedApiKey = maskApiKey(plaintext);
        } catch (err) {
          this.logger.warn({ err }, 'failed to decrypt LLM API key for admin view');
        }
      }

      const provider = row.provider as LlmProviderKind;
      return {
        provider,
        model: row.model,
        fastModel: row.fastModel,
        baseUrl: row.baseUrl ?? null,
        maskedApiKey,
        hasApiKey: Boolean(row.apiKeyCipher),
      };
    }

    // No DB row — synthesise a view from env (plaintext key is masked, never returned).
    const envConfig = this.resolveFromEnv();
    const envKey = process.env.LLM_API_KEY ?? '';
    return {
      provider: envConfig.provider,
      model: envConfig.modelId,
      fastModel: envConfig.fastModelId,
      baseUrl: envConfig.baseUrl ?? null,
      maskedApiKey: envKey ? maskApiKey(envKey) : null,
      hasApiKey: Boolean(envKey),
    };
  }

  /**
   * Upsert the single LLM config row. Re-encrypts the API key ONLY when a new
   * key is supplied — a model-only edit leaves the stored cipher untouched.
   * Throws BadRequestException when baseUrl is missing for *-compatible kinds.
   */
  async upsert(input: UpsertLlmConfigInput, actorId: string): Promise<AdminLlmConfigView> {
    if (!LLM_PROVIDER_KINDS.includes(input.provider)) {
      throw new BadRequestException(`Unknown LLM provider kind: ${input.provider}`);
    }
    // M1 — reject empty/whitespace-only model names so adapters never receive
    // a blank model ID that would produce a cryptic SDK error downstream.
    if (!input.model.trim() || !input.fastModel.trim()) {
      throw new BadRequestException('model and fastModel are required');
    }
    if (COMPATIBLE_KINDS.has(input.provider) && !input.baseUrl) {
      throw new BadRequestException(`baseUrl is required for provider kind '${input.provider}'`);
    }

    const [existingRow] = await this.db.select().from(llmProviderConfig).limit(1);

    let cipherToStore: string | null = existingRow?.apiKeyCipher ?? null;
    let keyIdToStore: string | null = existingRow?.apiKeyKeyId ?? null;

    if (input.apiKey) {
      const encrypted = await this.crypto.encrypt('llm', input.apiKey);
      cipherToStore = encrypted.ciphertext;
      keyIdToStore = encrypted.keyId;
    }

    const baseUrlToStore = input.baseUrl ?? null;

    const values = {
      provider: input.provider,
      model: input.model,
      fastModel: input.fastModel,
      baseUrl: baseUrlToStore,
      apiKeyCipher: cipherToStore,
      apiKeyKeyId: keyIdToStore,
      updatedBy: actorId,
      updatedAt: new Date(),
    };

    if (existingRow) {
      await this.db
        .update(llmProviderConfig)
        .set(values)
        .where(eq(llmProviderConfig.id, existingRow.id));
    } else {
      await this.db.insert(llmProviderConfig).values(values);
    }

    return this.getAdminView();
  }

  /** True when a DB row has an API key OR an env key is present. */
  async isConfigured(): Promise<boolean> {
    const [row] = await this.db.select().from(llmProviderConfig).limit(1);
    if (row?.apiKeyCipher) return true;
    return Boolean(process.env.LLM_API_KEY);
  }

  // ── private helpers ──────────────────────────────────────────────────────────

  private resolveFromEnv(): ResolvedActiveConfig {
    const rawProvider = process.env.LLM_PROVIDER ?? 'gemini';

    let provider: LlmProviderKind;
    if (LEGACY_OPENAI_COMPATIBLE.has(rawProvider)) {
      provider = 'openai-compatible';
    } else if (LLM_PROVIDER_KINDS.includes(rawProvider as LlmProviderKind)) {
      provider = rawProvider as LlmProviderKind;
    } else {
      // M4 — unknown env value; warn and fall back to gemini so the service
      // stays operational rather than crashing on startup.
      this.logger.warn(
        `LLM_PROVIDER env value '${rawProvider}' is not a known provider kind — falling back to 'gemini'`,
      );
      provider = 'gemini';
    }

    return {
      provider,
      modelId: process.env.LLM_MODEL ?? 'gemini-3-flash-preview',
      fastModelId: process.env.LLM_FAST_MODEL ?? 'gemini-3-flash-lite-preview',
      apiKey: process.env.LLM_API_KEY ?? '',
      baseUrl: process.env.LITELLM_BASE_URL || undefined,
    };
  }
}
