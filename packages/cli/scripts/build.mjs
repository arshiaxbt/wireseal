// SPDX-License-Identifier: Apache-2.0
import { chmodSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const pkgRoot = path.resolve(__dirname, '..');
const distDir = path.join(pkgRoot, 'dist');

if (process.argv.includes('--verify-dts')) {
  const dtsFiles = readdirSync(distDir).filter((f) => f.endsWith('.d.ts'));
  if (dtsFiles.length === 0) {
    throw new Error('No .d.ts files found in packages/cli/dist!');
  }
  for (const file of dtsFiles) {
    const fullPath = path.join(distDir, file);
    const content = readFileSync(fullPath, 'utf8');
    if (/(?:@wireseal\/|wireseal-verify)/.test(content)) {
      throw new Error(`Published declaration dist/${file} still references a workspace package!`);
    }
  }
  console.log(`Verified ${dtsFiles.length} self-contained .d.ts files in @wireseal/cli/dist`);
  process.exit(0);
}

rmSync(distDir, { recursive: true, force: true });

/** @type {import('esbuild').BuildOptions} */
const sharedOptions = {
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  packages: 'bundle',
  external: ['node:*'],
  minify: true,
  sourcemap: false,
  treeShaking: true,
  logLevel: 'info',
};

await esbuild.build({
  ...sharedOptions,
  entryPoints: [path.join(pkgRoot, 'src/cli.ts')],
  outfile: path.join(distDir, 'cli.js'),
});

await esbuild.build({
  ...sharedOptions,
  entryPoints: [path.join(pkgRoot, 'src/index.ts')],
  outfile: path.join(distDir, 'index.js'),
});

const cliPath = path.join(distDir, 'cli.js');
let cliContent = readFileSync(cliPath, 'utf8');
const shebang = '#!/usr/bin/env node\n';
cliContent = cliContent.replace(/^(#!\/usr\/bin\/env node\r?\n)+/, '');
writeFileSync(cliPath, `${shebang}${cliContent}`, 'utf8');
chmodSync(cliPath, 0o755);

for (const file of ['cli.js', 'index.js']) {
  const fullPath = path.join(distDir, file);
  const content = readFileSync(fullPath, 'utf8');
  if (/from\s+["'](?:@wireseal\/|wireseal-verify)["']/.test(content)) {
    throw new Error(`Bundled ${file} still contains an external workspace import!`);
  }
  const kb = (statSync(fullPath).size / 1024).toFixed(1);
  console.log(`Built @wireseal/cli dist/${file} (${kb} KiB)`);
}
