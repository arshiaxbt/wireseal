import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      'cloudflare:workers': resolve(
        import.meta.dirname,
        'src/__tests__/cloudflare-workers-shim.ts',
      ),
    },
  },
  test: {
    environment: 'node',
    setupFiles: ['../../scripts/vitest-local-fetch.mjs'],
    include: ['src/__tests__/**/*.test.ts'],
  },
});
