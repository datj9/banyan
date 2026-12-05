/**
 * Regression tests for PayrollController PDF-password resolution (HR-43 review
 * findings H-1 + H-2).
 *
 * H-1 — concurrent first-downloads of a legacy payslip must not serve a PDF
 *       locked with a password that was never persisted/emailed. The conditional
 *       UPDATE ... RETURNING decides the winner; the loser re-reads and serves
 *       the canonical password.
 * H-2 — the password ciphertext must be decrypted with its OWN keyId
 *       (pdf_password_key_id), not the totals keyId.
 *
 * These exercise the private resolvePayslipPassword / lazyGenerateAndStorePassword
 * paths through a typed cast — the public download handler is integration-tested
 * elsewhere; here we isolate the race + keyId logic with mocked db + crypto.
 */
import { describe, it, expect, vi } from 'vitest';
import { PayrollController } from '@/hr/payroll.controller';
import type { CryptoProvider } from '@/crypto/crypto.port';

interface ResolvedPayslipStub {
  payslipId: string;
  employeeId: string;
  email: string;
  employeeName: string;
  period: string;
}

const SLIP: ResolvedPayslipStub = {
  payslipId: 'payslip-1',
  employeeId: 'emp-1',
  email: 'employee@example.com',
  employeeName: 'Test Employee',
  period: '2026-04',
};

// Minimal CryptoProvider double. encrypt tags ciphertext with a recognizable
// keyId so we can assert which keyId decrypt receives.
function makeCrypto(): CryptoProvider {
  return {
    encrypt: vi.fn(async (_field, plaintext: string) => ({
      ciphertext: `cipher(${plaintext})`,
      keyId: 'password-key-v2',
    })),
    decrypt: vi.fn(async (_field, ciphertext: string) =>
      ciphertext.replace(/^cipher\((.*)\)$/, '$1'),
    ),
    encryptNumber: vi.fn(),
    decryptNumber: vi.fn(),
  } as unknown as CryptoProvider;
}

// Build a controller with injected db + crypto; other deps are unused on this path.
function makeController(db: unknown, crypto: CryptoProvider): PayrollController {
  return new PayrollController(db as never, crypto, { record: vi.fn() } as never, undefined);
}

type PrivateResolver = {
  resolvePayslipPassword(payslipId: string, slip: ResolvedPayslipStub): Promise<string | null>;
};

describe('resolvePayslipPassword — existing password (H-2 keyId)', () => {
  it('decrypts with pdf_password_key_id, not the totals key_id', async () => {
    const crypto = makeCrypto();
    const db = {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [
              {
                pdfPasswordEncrypted: 'cipher(StoredPass123!)',
                pdfPasswordKeyId: 'password-key-v2',
                keyId: 'totals-key-v1',
              },
            ],
          }),
        }),
      }),
    };

    const controller = makeController(db, crypto);
    const result = await (controller as unknown as PrivateResolver).resolvePayslipPassword(
      SLIP.payslipId,
      SLIP,
    );

    expect(result).toBe('StoredPass123!');
    expect(crypto.decrypt).toHaveBeenCalledWith(
      'payslip',
      'cipher(StoredPass123!)',
      'password-key-v2',
    );
  });

  it('falls back to totals key_id when pdf_password_key_id is null (legacy rows)', async () => {
    const crypto = makeCrypto();
    const db = {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [
              {
                pdfPasswordEncrypted: 'cipher(LegacyPass!)',
                pdfPasswordKeyId: null,
                keyId: 'totals-key-v1',
              },
            ],
          }),
        }),
      }),
    };

    const controller = makeController(db, crypto);
    const result = await (controller as unknown as PrivateResolver).resolvePayslipPassword(
      SLIP.payslipId,
      SLIP,
    );

    expect(result).toBe('LegacyPass!');
    expect(crypto.decrypt).toHaveBeenCalledWith('payslip', 'cipher(LegacyPass!)', 'totals-key-v1');
  });
});

describe('lazyGenerateAndStorePassword — concurrent race (H-1)', () => {
  it('serves the canonical stored password when the UPDATE loses the race', async () => {
    const crypto = makeCrypto();
    // First select: no password yet → triggers lazy generation.
    // UPDATE ... RETURNING → empty array (lost race).
    // Re-read select → the winner's stored ciphertext.
    let selectCall = 0;
    const db = {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => {
              selectCall += 1;
              if (selectCall === 1) {
                return [
                  { pdfPasswordEncrypted: null, pdfPasswordKeyId: null, keyId: 'totals-key-v1' },
                ];
              }
              return [
                {
                  pdfPasswordEncrypted: 'cipher(WinnerPass99!)',
                  pdfPasswordKeyId: 'password-key-v2',
                  keyId: 'totals-key-v1',
                },
              ];
            },
          }),
        }),
      }),
      update: () => ({
        set: () => ({
          where: () => ({
            returning: async () => [], // lost the race — zero rows updated
          }),
        }),
      }),
    };

    const controller = makeController(db, crypto);
    const result = await (controller as unknown as PrivateResolver).resolvePayslipPassword(
      SLIP.payslipId,
      SLIP,
    );

    // Must be the winner's password, NOT the locally generated one.
    expect(result).toBe('WinnerPass99!');
    expect(crypto.decrypt).toHaveBeenCalledWith(
      'payslip',
      'cipher(WinnerPass99!)',
      'password-key-v2',
    );
  });

  it('returns the freshly generated password and stores its keyId when the UPDATE wins', async () => {
    const crypto = makeCrypto();
    const updateSet = vi.fn(() => ({
      where: () => ({ returning: async () => [{ id: SLIP.payslipId }] }),
    }));
    const db = {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [
              { pdfPasswordEncrypted: null, pdfPasswordKeyId: null, keyId: 'totals-key-v1' },
            ],
          }),
        }),
      }),
      update: () => ({ set: updateSet }),
    };

    const controller = makeController(db, crypto);
    const result = await (controller as unknown as PrivateResolver).resolvePayslipPassword(
      SLIP.payslipId,
      SLIP,
    );

    // 32-char generated password returned to the caller.
    expect(result).toHaveLength(32);
    // keyId from encrypt() persisted alongside the ciphertext.
    expect(updateSet).toHaveBeenCalledWith(
      expect.objectContaining({ pdfPasswordKeyId: 'password-key-v2' }),
    );
  });
});
