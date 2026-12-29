import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const cloudflareWorkersShim = fileURLToPath(
  new URL('./src/__tests__/shims/cloudflare-workers.ts', import.meta.url),
);

export default defineConfig({
  resolve: {
    alias: {
      'cloudflare:workers': cloudflareWorkersShim,
    },
  },
  test: {
    environment: 'node',
    setupFiles: ['../../scripts/vitest-local-fetch.mjs'],
    include: ['src/__tests__/**/*.test.ts'],
  },
});
