// OpenBaoTransitProvider — CryptoProvider backed by OpenBao's Transit engine
// (the MPL-2.0 Vault fork). The raw 256-bit data keys NEVER leave OpenBao: the
// api sends plaintext to `transit/encrypt/<field>` and ciphertext to
// `transit/decrypt/<field>` over the internal docker network, holding only a
// revocable, TTL-bounded token (or an AppRole role_id/secret_id it logs in with)
// — not a forever master key. This is the HR-42 custody cutover.
//
// Topology note (HR-42 goal): OpenBao runs on the SAME host. That means a
// root/DevOps insider is NOT cryptographically locked out — Transit is an
// online decrypt *oracle*, and the same operator who runs the api runs OpenBao.
// What this DOES buy over the old SALARY_MASTER_KEY-in-env model: (1) no
// reusable long-lived key recoverable from api env/memory, (2) every decrypt is
// an OpenBao-audited, rate-limitable, REVOCABLE call, (3) a Postgres dump alone
// is inert. Prevention is out of scope on one host; detection (audit) is the
// compensating control — see the universal sensitive-read audit layer.
//
// C11 (no hand-rolled crypto): this provider performs ZERO cryptography itself.
// It is a thin HTTP client; OpenBao Transit (inheriting Vault's vetted AES-256-GCM
// path) does all key handling. Do not add key-wrapping logic here.
//
// Migration / dual-read (C8): rows written before the cutover carry a keyId of
// `local:<field>:v1` or the bare legacy `v1`, encrypted with the in-process
// AES-256-GCM master key — OpenBao cannot read those. The provider detects such
// keyIds and delegates to a LocalCryptoProvider fallback, so reads keep working
// with no flag-day; the next write re-encrypts through Transit.

import type { CryptoField, CryptoProvider, EncryptedValue } from '@/crypto/crypto.port';

const PROVIDER = 'openbao';

// OpenBao Transit ciphertext is self-describing: `vault:v<N>:<base64>` carries
// the key version, so our stored keyId only needs to name the provider + field.
function tag(field: CryptoField): string {
  return `${PROVIDER}:${field}`;
}

/** A keyId/ciphertext belongs to OpenBao if either names it. */
function isOpenBaoCiphertext(keyId: string, ciphertext: string): boolean {
  return keyId.startsWith(`${PROVIDER}:`) || ciphertext.startsWith('vault:');
}

export interface OpenBaoConfig {
  /** Base URL, e.g. http://openbao:8200 */
  address: string;
  /** Transit mount path (default 'transit'). */
  transitMount: string;
  /** Static token (dev / simple prod). Mutually usable with AppRole. */
  token?: string;
  /** AppRole role_id — if set with secretId, the provider logs in for a token. */
  roleId?: string;
  /** AppRole secret_id. */
  secretId?: string;
  /** Per-request timeout (ms). */
  timeoutMs: number;
}

type FetchFn = typeof globalThis.fetch;

export class OpenBaoTransitProvider implements CryptoProvider {
  private cachedToken: string | null = null;

  constructor(
    private readonly config: OpenBaoConfig,
    /** Fallback for legacy locally-encrypted rows (dual-read for migration). */
    private readonly legacyFallback: CryptoProvider,
    private readonly fetchFn: FetchFn = globalThis.fetch,
  ) {}

  async encrypt(field: CryptoField, plaintext: string): Promise<EncryptedValue> {
    const ciphertext = await this.transit('encrypt', field, {
      plaintext: Buffer.from(plaintext, 'utf8').toString('base64'),
    });
    return { ciphertext, keyId: tag(field) };
  }

  async decrypt(field: CryptoField, ciphertext: string, keyId: string): Promise<string> {
    if (!isOpenBaoCiphertext(keyId, ciphertext)) {
      // Legacy AES-256-GCM row written before the cutover — OpenBao can't read it.
      return this.legacyFallback.decrypt(field, ciphertext, keyId);
    }
    const b64 = await this.transit('decrypt', field, { ciphertext });
    return Buffer.from(b64, 'base64').toString('utf8');
  }

  async encryptNumber(field: CryptoField, amount: number): Promise<EncryptedValue> {
    if (!Number.isFinite(amount) || amount < 0) {
      throw new Error('encryptNumber: amount must be a non-negative finite number');
    }
    return this.encrypt(field, amount.toString());
  }

  async decryptNumber(field: CryptoField, ciphertext: string, keyId: string): Promise<number> {
    const parsed = Number(await this.decrypt(field, ciphertext, keyId));
    if (!Number.isFinite(parsed)) {
      throw new Error('decryptNumber: decrypted payload is not a number');
    }
    return parsed;
  }

  // ── internals ──────────────────────────────────────────────────────────────

  /**
   * One Transit operation. Returns the `ciphertext` (encrypt) or base64
   * `plaintext` (decrypt) field from the response. Throws loudly on any
   * non-2xx or shape mismatch — NEVER returns a wrong/partial value, so a
   * failed decrypt surfaces as an error rather than silently corrupt data.
   */
  private async transit(
    op: 'encrypt' | 'decrypt',
    field: CryptoField,
    body: Record<string, string>,
  ): Promise<string> {
    const token = await this.ensureToken();
    const url = `${this.config.address}/v1/${this.config.transitMount}/${op}/${field}`;

    const response = await this.httpJson(url, token, body);
    const value = op === 'encrypt' ? response?.data?.ciphertext : response?.data?.plaintext;
    if (typeof value !== 'string' || value.length === 0) {
      throw new Error(
        `OpenBao transit ${op}/${field}: missing ${op === 'encrypt' ? 'ciphertext' : 'plaintext'} in response`,
      );
    }
    return value;
  }

  /** Resolve a usable token: static token, or AppRole login (cached). */
  private async ensureToken(): Promise<string> {
    if (this.config.token) return this.config.token;
    if (this.cachedToken) return this.cachedToken;
    if (this.config.roleId && this.config.secretId) {
      this.cachedToken = await this.appRoleLogin();
      return this.cachedToken;
    }
    throw new Error('OpenBaoTransitProvider: no token and no AppRole credentials configured');
  }

  private async appRoleLogin(): Promise<string> {
    const url = `${this.config.address}/v1/auth/approle/login`;
    const response = await this.httpJson(url, undefined, {
      role_id: this.config.roleId as string,
      secret_id: this.config.secretId as string,
    });
    const token = response?.auth?.client_token;
    if (typeof token !== 'string' || token.length === 0) {
      throw new Error('OpenBao AppRole login: no client_token in response');
    }
    return token;
  }

  /**
   * POST JSON with a timeout. On a 403 (token expired/revoked) during a Transit
   * call, drops the cached AppRole token so the next call re-logs in.
   */
  private async httpJson(
    url: string,
    token: string | undefined,
    body: Record<string, string>,
  ): Promise<{
    data?: { ciphertext?: string; plaintext?: string };
    auth?: { client_token?: string };
  }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);
    try {
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (token) headers['x-vault-token'] = token;
      const res = await this.fetchFn(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (res.status === 403 && !this.config.token) {
        this.cachedToken = null; // force AppRole re-login next call
      }
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        throw new Error(`OpenBao HTTP ${res.status} for ${url}: ${detail.slice(0, 200)}`);
      }
      return (await res.json()) as Awaited<ReturnType<OpenBaoTransitProvider['httpJson']>>;
    } finally {
      clearTimeout(timer);
    }
  }
}
