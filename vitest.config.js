import { defineConfig } from 'vitest/config';

/**
 * Vitest config for fast, deterministic unit tests.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.js'],
    coverage: {
      provider: 'v8',
      enabled: true,
      all: true,
      include: ['src/**/*.js'],
      exclude: ['src/**/*.test.js', 'src/main.js'],
      thresholds: {
        lines: 90,
        functions: 90,
        branches: 80,
        statements: 90,
      }
    },
  },
});
