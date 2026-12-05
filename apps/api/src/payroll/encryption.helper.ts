// Minimal AES-256-GCM helper for salary/account/tax-id at rest.
// Lane H may replace this with a key-rotation-aware version; callers should
// only depend on encryptSalary / decryptSalary signatures.

import { Logger } from '@nestjs/common';
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';

const ALGO = 'aes-256-gcm';
const IV_LEN = 12; // GCM standard
const TAG_LEN = 16;
const KEY_VERSION = 'v1';

const logger = new Logger('PayrollEncryption');

let cachedKey: Buffer | null = null;

function masterKey(): Buffer {
  if (cachedKey) return cachedKey;
  // Support both PAYROLL_KEY and SALARY_MASTER_KEY_BASE64 (legacy alias)
  const env = process.env.PAYROLL_KEY ?? process.env.SALARY_MASTER_KEY_BASE64;
  if (env) {
    const key = Buffer.from(env, 'base64');
    if (key.length !== 32) {
      throw new Error('PAYROLL_KEY must decode to 32 bytes (base64-encoded 256-bit key)');
    }
    cachedKey = key;
    return key;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('PAYROLL_KEY (or SALARY_MASTER_KEY_BASE64) env var required in production');
  }
  // Dev-only fallback: derived from a non-secret default. Logged loudly so
  // nobody mistakes this for real protection.

  logger.warn('[payroll] WARN: using dev encryption key — set PAYROLL_KEY in non-dev environments');
  cachedKey = scryptSync('hr-portal-dev', 'payroll-salt', 32);
  return cachedKey;
}

export function encryptSecret(plaintext: string): { ciphertext: string; keyId: string } {
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv(ALGO, masterKey(), iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  // Format: base64(iv || tag || ciphertext)
  return {
    ciphertext: Buffer.concat([iv, tag, enc]).toString('base64'),
    keyId: KEY_VERSION,
  };
}

export function decryptSecret(ciphertext: string, _keyId: string): string {
  const buf = Buffer.from(ciphertext, 'base64');
  if (buf.length < IV_LEN + TAG_LEN) throw new Error('ciphertext too short');
  const iv = buf.subarray(0, IV_LEN);
  const tag = buf.subarray(IV_LEN, IV_LEN + TAG_LEN);
  const enc = buf.subarray(IV_LEN + TAG_LEN);
  const decipher = createDecipheriv(ALGO, masterKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
}

export function encryptSalary(amount: number): { ciphertext: string; keyId: string } {
  if (!Number.isFinite(amount) || amount < 0) {
    throw new Error('encryptSalary: amount must be a non-negative finite number');
  }
  return encryptSecret(amount.toString());
}

export function decryptSalary(ciphertext: string, keyId: string): number {
  const n = Number(decryptSecret(ciphertext, keyId));
  if (!Number.isFinite(n)) throw new Error('decryptSalary: decrypted payload is not a number');
  return n;
}
