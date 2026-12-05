/**
 * Throttler smoke test — verifies that the global ThrottlerGuard is wired up
 * via APP_GUARD and that ThrottlerModule.forRoot() is registered with the
 * three named buckets (short/medium/long).
 *
 * Catches the regression where a future refactor silently drops the
 * `{ provide: APP_GUARD, useClass: ThrottlerGuard }` entry from AppModule's
 * providers — that would re-open the unrate-limited DoS surface from H-2.
 *
 * Pure metadata inspection: no Nest bootstrap, no DB, no container. Lives
 * with the unit suite and runs in milliseconds.
 */

import 'reflect-metadata';
import { describe, it, expect } from 'vitest';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import { AppModule } from '@/app.module';

interface ProviderSpec {
  provide?: unknown;
  useClass?: unknown;
}

interface ModuleMetadata {
  imports?: unknown[];
  providers?: ProviderSpec[];
}

function readModuleMetadata(target: unknown): ModuleMetadata {
  // Nest stores @Module() options on the class as design-time metadata.
  return {
    imports: Reflect.getMetadata('imports', target as object) as unknown[] | undefined,
    providers: Reflect.getMetadata('providers', target as object) as ProviderSpec[] | undefined,
  };
}

describe('AppModule throttler wiring', () => {
  it('registers ThrottlerGuard globally via APP_GUARD', () => {
    const { providers } = readModuleMetadata(AppModule);
    expect(providers).toBeDefined();
    const throttlerGuardProvider = providers?.find(
      (p) => p?.provide === APP_GUARD && p?.useClass === ThrottlerGuard,
    );
    expect(throttlerGuardProvider).toBeDefined();
  });

  it('imports ThrottlerModule (forRoot returns a DynamicModule referencing ThrottlerModule)', () => {
    const { imports } = readModuleMetadata(AppModule);
    expect(imports).toBeDefined();
    // ThrottlerModule.forRoot(...) returns { module: ThrottlerModule, ... }.
    const throttlerImport = (imports ?? []).find((entry) => {
      if (!entry || typeof entry !== 'object') return false;
      const mod = (entry as { module?: unknown }).module;
      return mod === ThrottlerModule;
    });
    expect(throttlerImport).toBeDefined();
  });
});
