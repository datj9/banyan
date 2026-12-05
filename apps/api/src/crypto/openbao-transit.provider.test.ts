// OpenBaoTransitProvider tests — fully mocked fetch, no live OpenBao. Verifies
// the HTTP contract, AppRole login + token re-acquisition on 403, the legacy
// dual-read fallback for pre-cutover rows, and fail-loud behavior on bad responses.

import { describe, it, expect, beforeAll, vi } from 'vitest';
import { OpenBaoTransitProvider, type OpenBaoConfig } from '@/crypto/openbao-transit.provider';
import { LocalCryptoProvider } from '@/crypto/local-crypto.provider';
import { encryptSalary, encryptSecret } from '@/payroll/encryption.helper';

beforeAll(() => {
  delete process.env.PAYROLL_KEY;
  delete process.env.SALARY_MASTER_KEY_BASE64;
});

const baseConfig: OpenBaoConfig = {
  address: 'http://openbao:8200',
  transitMount: 'transit',
  token: 'test-token',
  timeoutMs: 1000,
};

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

// A fake OpenBao Transit: encrypt wraps base64 plaintext as `vault:v1:<b64>`,
// decrypt unwraps it. Good enough to assert the provider's request/response wiring.
function fakeTransitFetch() {
  return vi.fn(async (url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}'));
    if (url.includes('/transit/encrypt/')) {
      return jsonResponse({ data: { ciphertext: `vault:v1:${body.plaintext}` } });
    }
    if (url.includes('/transit/decrypt/')) {
      const b64 = String(body.ciphertext).replace('vault:v1:', '');
      return jsonResponse({ data: { plaintext: b64 } });
    }
    throw new Error(`unexpected url ${url}`);
  });
}

describe('OpenBaoTransitProvider', () => {
  it('round-trips a string via transit encrypt/decrypt', async () => {
    const fetchFn = fakeTransitFetch();
    const provider = new OpenBaoTransitProvider(
      baseConfig,
      new LocalCryptoProvider(),
      fetchFn as never,
    );

    const { ciphertext, keyId } = await provider.encrypt('bank', '1234567890');
    expect(keyId).toBe('openbao:bank');
    expect(ciphertext.startsWith('vault:')).toBe(true);
    expect(await provider.decrypt('bank', ciphertext, keyId)).toBe('1234567890');
  });

  it('round-trips a number', async () => {
    const fetchFn = fakeTransitFetch();
    const provider = new OpenBaoTransitProvider(
      baseConfig,
      new LocalCryptoProvider(),
      fetchFn as never,
    );
    const { ciphertext, keyId } = await provider.encryptNumber('salary', 15_000_000);
    expect(await provider.decryptNumber('salary', ciphertext, keyId)).toBe(15_000_000);
  });

  it('sends the x-vault-token header and hits the right field path', async () => {
    const fetchFn = fakeTransitFetch();
    const provider = new OpenBaoTransitProvider(
      baseConfig,
      new LocalCryptoProvider(),
      fetchFn as never,
    );
    await provider.encrypt('tax', 'np-123');
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe('http://openbao:8200/v1/transit/encrypt/tax');
    expect((init?.headers as Record<string, string>)['x-vault-token']).toBe('test-token');
  });

  it('falls back to legacy provider for pre-cutover rows (bare v1 and local: tag)', async () => {
    const fetchFn = fakeTransitFetch();
    const provider = new OpenBaoTransitProvider(
      baseConfig,
      new LocalCryptoProvider(),
      fetchFn as never,
    );

    const legacySalary = encryptSalary(9_999_999); // keyId 'v1', AES-256-GCM
    expect(
      await provider.decryptNumber('salary', legacySalary.ciphertext, legacySalary.keyId),
    ).toBe(9_999_999);

    const legacySecret = encryptSecret('legacy-acct');
    expect(await provider.decrypt('bank', legacySecret.ciphertext, legacySecret.keyId)).toBe(
      'legacy-acct',
    );

    // Fallback path must NOT have called OpenBao.
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('logs in via AppRole when no static token, and re-logs in after a 403', async () => {
    let loginCount = 0;
    let decryptCount = 0;
    const fetchFn = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url.includes('/auth/approle/login')) {
        loginCount += 1;
        return jsonResponse({ auth: { client_token: `token-${loginCount}` } });
      }
      if (url.includes('/transit/decrypt/')) {
        decryptCount += 1;
        // First decrypt: token expired → 403 (forces re-login). Second: success.
        if (decryptCount === 1) return jsonResponse({ errors: ['permission denied'] }, 403);
        return jsonResponse({ data: { plaintext: Buffer.from('42').toString('base64') } });
      }
      throw new Error(`unexpected url ${url}`);
    });

    const provider = new OpenBaoTransitProvider(
      { ...baseConfig, token: undefined, roleId: 'r', secretId: 's' },
      new LocalCryptoProvider(),
      fetchFn as never,
    );

    // First call: login → decrypt 403 → throws (cached token cleared).
    await expect(provider.decrypt('salary', 'vault:v1:x', 'openbao:salary')).rejects.toThrow(/403/);
    // Second call: re-login (new token) → decrypt succeeds.
    expect(await provider.decrypt('salary', 'vault:v1:x', 'openbao:salary')).toBe('42');
    expect(loginCount).toBe(2); // logged in twice: initial + after 403 cleared cache
  });

  it('throws (fail-loud) when OpenBao returns a non-2xx', async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ errors: ['boom'] }, 500));
    const provider = new OpenBaoTransitProvider(
      baseConfig,
      new LocalCryptoProvider(),
      fetchFn as never,
    );
    await expect(provider.encrypt('salary', 'x')).rejects.toThrow(/HTTP 500/);
  });

  it('throws when response is missing the expected field', async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ data: {} }));
    const provider = new OpenBaoTransitProvider(
      baseConfig,
      new LocalCryptoProvider(),
      fetchFn as never,
    );
    await expect(provider.encrypt('salary', 'x')).rejects.toThrow(/missing ciphertext/);
  });
});
