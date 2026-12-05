// CryptoProvider — the single boundary the app uses to encrypt/decrypt sensitive
// fields (salary, bank account, tax id, payslip totals, offer comp, PII).
//
// Why an async port: today the only implementation is in-process AES-256-GCM
// (LocalCryptoProvider). HR-42 moves key custody to a networked service
// (HashiCorp Vault Transit, or AWS KMS later) where every operation is a round
// trip. Making the contract async now means call sites don't change shape when
// the implementation moves off-box.
//
// `field` names a logical key domain ('salary' | 'bank' | 'tax' | 'payslip' |
// 'offer' | 'pii' | 'llm'). LocalCryptoProvider ignores it (one master key);
// Vault/KMS map it to a named Transit key / CMK so a leak of one domain's key
// doesn't expose the others, and so rotation is per-domain.
// NOTE (OpenBao): the 'llm' domain maps to a Transit key named 'llm' that must
// be created in OpenBao before any encrypt in openbao mode (dev/local is fine
// without this — LocalCryptoProvider ignores the field value).

export const CRYPTO_PROVIDER = Symbol('CRYPTO_PROVIDER');

export type CryptoField = 'salary' | 'bank' | 'tax' | 'payslip' | 'offer' | 'pii' | 'llm';

export interface EncryptedValue {
  /** Opaque ciphertext blob, safe to persist as text. */
  ciphertext: string;
  /**
   * Provider + key-version tag, persisted alongside the ciphertext so a future
   * decrypt knows which provider/key produced it. Format: `<provider>:<field>:<version>`
   * e.g. `local:salary:v1`, `vault:salary:v1`. Legacy rows store the bare
   * version `v1` — providers MUST accept that as their own v1 for back-compat.
   */
  keyId: string;
}

export interface CryptoProvider {
  /** Encrypt a UTF-8 string for the given logical field/key domain. */
  encrypt(field: CryptoField, plaintext: string): Promise<EncryptedValue>;

  /** Decrypt a ciphertext previously produced by `encrypt` for this field. */
  decrypt(field: CryptoField, ciphertext: string, keyId: string): Promise<string>;

  /**
   * Encrypt a non-negative finite numeric amount (salary, payslip total, offer
   * comp). Convenience over `encrypt` so callers don't repeat the number
   * validation + toString dance.
   */
  encryptNumber(field: CryptoField, amount: number): Promise<EncryptedValue>;

  /** Decrypt a ciphertext back into a finite number. Throws if it isn't one. */
  decryptNumber(field: CryptoField, ciphertext: string, keyId: string): Promise<number>;
}
