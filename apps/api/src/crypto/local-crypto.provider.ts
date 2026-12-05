// LocalCryptoProvider — in-process AES-256-GCM, the implementation in use before
// HR-42 moved key custody off-box. It delegates to the battle-tested primitives
// in encryption.helper.ts so the actual crypto is unchanged; this class only
// adapts them to the async CryptoProvider port and the provider-tagged keyId.
//
// Back-compat: rows written before HR-42 carry the bare keyId `v1`. We accept
// both that and the new `local:<field>:v1` tag, and emit the new tag on encrypt.
// All variants use the same master key, so an old `v1` blob decrypts identically.

import { Injectable } from '@nestjs/common';
import {
  encryptSecret,
  decryptSecret,
  encryptSalary,
  decryptSalary,
} from '@/payroll/encryption.helper';
import type { CryptoField, CryptoProvider, EncryptedValue } from '@/crypto/crypto.port';

const PROVIDER = 'local';
const VERSION = 'v1';

function tag(field: CryptoField): string {
  return `${PROVIDER}:${field}:${VERSION}`;
}

@Injectable()
export class LocalCryptoProvider implements CryptoProvider {
  async encrypt(field: CryptoField, plaintext: string): Promise<EncryptedValue> {
    const { ciphertext } = encryptSecret(plaintext);
    return { ciphertext, keyId: tag(field) };
  }

  async decrypt(field: CryptoField, ciphertext: string, keyId: string): Promise<string> {
    return decryptSecret(ciphertext, keyId);
  }

  async encryptNumber(field: CryptoField, amount: number): Promise<EncryptedValue> {
    const { ciphertext } = encryptSalary(amount);
    return { ciphertext, keyId: tag(field) };
  }

  async decryptNumber(field: CryptoField, ciphertext: string, keyId: string): Promise<number> {
    return decryptSalary(ciphertext, keyId);
  }
}
