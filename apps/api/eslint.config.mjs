import rootConfig from '../../eslint.config.mjs';
import tseslint from 'typescript-eslint';

/** @type {import('eslint').Linter.Config[]} */
export default tseslint.config(
  ...rootConfig,
  {
    files: ['src/**/*.ts'],
    rules: {
      // NestJS uses empty interfaces for module typing
      '@typescript-eslint/no-empty-interface': 'off',
      // Decorators require this pattern
      '@typescript-eslint/no-unused-expressions': 'off',
      // All runtime logging must go through the Nest/pino logger so it gets
      // structured + redacted. CLI seeds/tests/migrations are allowed below.
      'no-console': 'error',
    },
  },
  {
    // Carve-outs: one-shot CLI scripts and test files keep console.* — they
    // run outside the Nest container so the pino logger isn't bootstrapped.
    files: [
      'src/seed.ts',
      'src/db/migrate.ts',
      'src/**/seed/**/*.ts',
      'src/**/*.spec.ts',
      'src/**/*.test.ts',
    ],
    rules: {
      'no-console': 'off',
    },
  },
);
