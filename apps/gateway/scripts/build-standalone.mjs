// SPDX-License-Identifier: AGPL-3.0-only
import { mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const gatewayRoot = path.resolve(__dirname, '..');
const outDir = path.join(gatewayRoot, 'dist-standalone');
const shimPath = path.join(gatewayRoot, 'src/__tests__/shims/cloudflare-workers.ts');

mkdirSync(outDir, { recursive: true });

const cloudflareShimPlugin = {
  name: 'cloudflare-workers-standalone-shim',
  setup(build) {
    build.onResolve({ filter: /^cloudflare:workers$/ }, () => ({
      path: shimPath,
    }));
  },
};

const outFile = path.join(outDir, 'server.mjs');

await esbuild.build({
  entryPoints: [path.join(gatewayRoot, 'src/standalone.ts')],
  outfile: outFile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  packages: 'bundle',
  external: ['node:*'],
  plugins: [cloudflareShimPlugin],
  minify: true,
  sourcemap: false,
  treeShaking: true,
  banner: {
    js: 'import { createRequire as __wiresealCreateRequire } from "node:module"; const require = __wiresealCreateRequire(import.meta.url);',
  },
  logLevel: 'info',
});

const kb = (statSync(outFile).size / 1024).toFixed(1);
console.log(`Built standalone Wireseal gateway server: ${outFile} (${kb} KiB)`);
