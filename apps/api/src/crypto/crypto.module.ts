// CryptoModule — provides the app-wide CryptoProvider behind the CRYPTO_PROVIDER
// token. Global so any feature module can inject it without re-importing.
//
// HR-42 key custody:
//   - Default / dev / test: LocalCryptoProvider (in-process AES-256-GCM). No
//     external dependency, so unit tests and local dev run with no OpenBao.
//   - Production cutover: when CRYPTO_PROVIDER_KIND=openbao, bind
//     OpenBaoTransitProvider — the 256-bit keys live in OpenBao (Transit), the
//     api holds only a revocable token/AppRole. LocalCryptoProvider is still
//     constructed and injected as the legacy dual-read fallback so rows written
//     before the cutover (keyId `local:<field>:v1` / bare `v1`) keep decrypting
//     with no flag-day migration.
//
// Only this factory changes between modes; every call site stays put behind the
// async CRYPTO_PROVIDER port.

import { Global, Module } from '@nestjs/common';
import { CRYPTO_PROVIDER, type CryptoProvider } from '@/crypto/crypto.port';
import { LocalCryptoProvider } from '@/crypto/local-crypto.provider';
import { OpenBaoTransitProvider, type OpenBaoConfig } from '@/crypto/openbao-transit.provider';

function buildOpenBaoConfig(): OpenBaoConfig {
  const address = process.env.OPENBAO_ADDR;
  if (!address) {
    throw new Error('CRYPTO_PROVIDER_KIND=openbao but OPENBAO_ADDR is not set');
  }
  const token = process.env.OPENBAO_TOKEN;
  const roleId = process.env.OPENBAO_ROLE_ID;
  const secretId = process.env.OPENBAO_SECRET_ID;
  if (!token && !(roleId && secretId)) {
    throw new Error(
      'CRYPTO_PROVIDER_KIND=openbao requires OPENBAO_TOKEN, or OPENBAO_ROLE_ID + OPENBAO_SECRET_ID',
    );
  }
  return {
    address,
    transitMount: process.env.OPENBAO_TRANSIT_MOUNT ?? 'transit',
    token,
    roleId,
    secretId,
    timeoutMs: Number(process.env.OPENBAO_TIMEOUT_MS ?? 5000),
  };
}

function cryptoProviderFactory(): CryptoProvider {
  const local = new LocalCryptoProvider();
  if ((process.env.CRYPTO_PROVIDER_KIND ?? 'local').toLowerCase() === 'openbao') {
    return new OpenBaoTransitProvider(buildOpenBaoConfig(), local);
  }
  return local;
}

@Global()
@Module({
  providers: [{ provide: CRYPTO_PROVIDER, useFactory: cryptoProviderFactory }],
  exports: [CRYPTO_PROVIDER],
})
export class CryptoModule {}
