import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
      '@test': resolve(__dirname, 'test'),
    },
  },
  test: {
    globals: true,
    environment: 'node',
    exclude: [
      'node_modules/**',
      'dist/**',
      // Integration tests run via vitest.integration.config.ts; excluding them
      // here keeps `pnpm test` fast and Docker-free.
      'src/**/*.integration.test.ts',
      'test/**/*.integration.test.ts',
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov', 'html'],
      exclude: [
        '**/*.test.ts',
        '**/*.test.tsx',
        '**/migrations/**',
        '**/seed*.ts',
        '**/dist/**',
        '**/.next/**',
      ],
    },
  },
});
