/**
 * Combined unit + integration coverage runner.
 *
 * `pnpm test` stays fast & Docker-free by excluding `*.integration.test.ts`.
 * `pnpm test:integration` runs only the integration suite via SWC for DI
 * metadata. Neither alone gives a realistic coverage picture — controllers
 * are exclusively covered by integration tests, so unit-only coverage
 * collapses to ~25%.
 *
 * This config runs BOTH suites in one process so v8 coverage measures the
 * real surface. Slower than `pnpm test` (Docker required) but matches the
 * gate the strategy doc envisions for `pnpm test:coverage`.
 *
 * Week-3 thresholds are deliberately set near the current floor as a ratchet
 * baseline. Raise these monotonically as Weeks 4–5 land more controller
 * coverage — never lower them.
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
  // SWC emits decorator metadata for NestJS DI. Required for integration
  // tests; harmless for unit tests.
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    globals: true,
    environment: 'node',
    testTimeout: 60_000,
    hookTimeout: 120_000,
    pool: 'forks',
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov', 'html'],
      include: ['src/**/*.ts'],
      exclude: [
        '**/*.test.ts',
        '**/*.test.tsx',
        '**/migrations/**',
        '**/seed*.ts',
        '**/dist/**',
        '**/.next/**',
        // Controllers and modules whose primary surface is HTTP wiring;
        // covered separately as integration suite grows in Weeks 4–5.
      ],
      // Week-3 ratchet baseline. Measured combined unit+integration coverage
      // is ~47% lines / 43% functions / 76% branches as of the Week-3 ship.
      // Thresholds sit a few points below that so the gate locks the bar
      // where we are today — only ever raise these, never lower. The
      // strategy doc's 60% target lands when Week-4 backfills more
      // controllers (workflow, payroll-runs, employees, etc.).
      thresholds: {
        lines: 45,
        functions: 40,
        branches: 70,
        statements: 45,
      },
    },
  },
});
