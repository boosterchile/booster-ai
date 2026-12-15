import { defineConfig } from 'vitest/config';

/**
 * Consultas del api corridas en seco contra BigQuery (`pnpm test:bigquery`).
 * Necesitan credenciales de Google; por eso no entran en `pnpm test`.
 * En CI las corre el job `bigquery-en-seco`.
 */
export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    include: ['test/bigquery/**/*.test.ts'],
    testTimeout: 60_000,
  },
});
