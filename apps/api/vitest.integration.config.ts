/**
 * Integration test runner config — separate from `vitest.config.ts` so that
 * `pnpm test` stays fast (unit tests only) and `pnpm test:integration`
 * picks up the slow Testcontainers-backed suite.
 *
 * Naming convention: integration tests live alongside source as
 * `*.integration.test.ts` so they're easy to spot in code review.
 */

import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';
import swc from 'unplugin-swc';

export default defineConfig({
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
      '@test': resolve(__dirname, 'test'),
    },
  },
  // NestJS DI requires `design:paramtypes` decorator metadata. Vitest's
  // default esbuild transform does not emit it; SWC does. The plugin runs
  // during test transform so AppModule's providers can be instantiated.
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.integration.test.ts', 'test/**/*.integration.test.ts'],
    // Containers + Nest bootstrap need real time. Keep generous.
    testTimeout: 60_000,
    hookTimeout: 120_000,
    // Each file gets its own container. Forks isolate process state so a
    // crashed app in one file doesn't poison the next. Default fork count
    // is left to vitest — Testcontainers picks free ports automatically.
    pool: 'forks',
  },
});
