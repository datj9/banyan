// LocalCryptoProvider round-trip + back-compat tests. Verifies the async port
// preserves the exact behavior of the pre-HR-42 encryption.helper.ts, including
// decrypting legacy rows whose keyId is the bare `v1` tag.

import { describe, it, expect, beforeAll } from 'vitest';
import { LocalCryptoProvider } from '@/crypto/local-crypto.provider';
import { encryptSalary, encryptSecret } from '@/payroll/encryption.helper';

// Force the deterministic dev key (encryption.helper falls back to a scrypt-derived
// key when PAYROLL_KEY is unset and NODE_ENV !== 'production').
beforeAll(() => {
  delete process.env.PAYROLL_KEY;
  delete process.env.SALARY_MASTER_KEY_BASE64;
});

describe('LocalCryptoProvider', () => {
  const crypto = new LocalCryptoProvider();

  it('round-trips a string secret', async () => {
    const { ciphertext, keyId } = await crypto.encrypt('bank', '1234567890');
    expect(ciphertext).not.toContain('1234567890');
    expect(await crypto.decrypt('bank', ciphertext, keyId)).toBe('1234567890');
  });

  it('round-trips a numeric amount', async () => {
    const { ciphertext, keyId } = await crypto.encryptNumber('salary', 15_000_000);
    expect(await crypto.decryptNumber('salary', ciphertext, keyId)).toBe(15_000_000);
  });

  it('tags keyId with provider and field', async () => {
    const salary = await crypto.encryptNumber('salary', 1);
    const bank = await crypto.encrypt('bank', 'x');
    expect(salary.keyId).toBe('local:salary:v1');
    expect(bank.keyId).toBe('local:bank:v1');
  });

  it('decrypts legacy rows whose keyId is the bare "v1" tag', async () => {
    // Simulate a pre-HR-42 row: encrypted via the raw helper, stored keyId 'v1'.
    const legacy = encryptSalary(9_999_999);
    expect(legacy.keyId).toBe('v1');
    expect(await crypto.decryptNumber('salary', legacy.ciphertext, legacy.keyId)).toBe(9_999_999);

    const legacySecret = encryptSecret('legacy-account');
    expect(await crypto.decrypt('bank', legacySecret.ciphertext, legacySecret.keyId)).toBe(
      'legacy-account',
    );
  });

  it('rejects a negative amount on encryptNumber', async () => {
    await expect(crypto.encryptNumber('salary', -1)).rejects.toThrow();
  });

  it('throws when decryptNumber payload is not a number', async () => {
    const { ciphertext, keyId } = await crypto.encrypt('salary', 'not-a-number');
    await expect(crypto.decryptNumber('salary', ciphertext, keyId)).rejects.toThrow();
  });

  it("round-trips a string secret for field='llm' (HR-42 CryptoField extension)", async () => {
    const plaintextKey = 'sk-ant-my-llm-api-key-1234';
    const { ciphertext, keyId } = await crypto.encrypt('llm', plaintextKey);

    // Ciphertext must not contain the plaintext
    expect(ciphertext).not.toContain(plaintextKey);
    // KeyId must be tagged with the 'llm' domain
    expect(keyId).toBe('local:llm:v1');
    // Round-trip decryption must restore the original value
    expect(await crypto.decrypt('llm', ciphertext, keyId)).toBe(plaintextKey);
  });
});
