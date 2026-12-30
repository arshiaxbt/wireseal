// SPDX-License-Identifier: AGPL-3.0-only
// After building workspace dependencies, run node apps/gateway/scripts/bench-worker.mjs [--quick].
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
const workerd = createRequire(require.resolve('wrangler'))('workerd').default;
const parent = join(import.meta.dirname, '../artifacts');
mkdirSync(parent, { recursive: true });
const cwd = mkdtempSync(join(parent, 'bench-'));
try {
  await build({
    entryPoints: [join(import.meta.dirname, 'hot-paths.mjs')],
    bundle: true, format: 'esm', platform: 'node', external: ['cloudflare:*'],
    // The unused Postgres client imports Node's performance object.
    alias: { perf_hooks: 'data:text/javascript,export const performance=globalThis.performance' },
    outfile: join(cwd, 'bench.mjs'),
  });
  // No sockets, production bindings or Wrangler environment files.
  writeFileSync(join(cwd, 'bench.capnp'), `using Workerd = import "/workerd/workerd.capnp";
    const config :Workerd.Config = (services = [(name = "gateway", worker = (
      modules = [(name = "bench.mjs", esModule = embed "bench.mjs")],
      compatibilityDate = "2025-12-01", compatibilityFlags = ["nodejs_compat"]))]);`);
  const flags = process.argv.includes('--quick') ? ['--quick'] : [];
  execFileSync(workerd, ['bench', '--no-startup', ...flags, join(cwd, 'bench.capnp')], { stdio: 'inherit' });
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
