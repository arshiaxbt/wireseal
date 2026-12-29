// SPDX-License-Identifier: Apache-2.0
import { chmodSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const pkgRoot = path.resolve(__dirname, '..');
const distDir = path.join(pkgRoot, 'dist');

function collectDtsFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectDtsFiles(full));
    else if (entry.name.endsWith('.d.ts')) out.push(full);
  }
  return out;
}

if (process.argv.includes('--verify-dts')) {
  const dtsFiles = collectDtsFiles(distDir);
  if (dtsFiles.length === 0) {
    throw new Error('No .d.ts files found in packages/verify-cli/dist!');
  }
  for (const fullPath of dtsFiles) {
    const rel = path.relative(pkgRoot, fullPath);
    const content = readFileSync(fullPath, 'utf8');
    if (/(?:from\s+['"]|import\s*\(\s*['"])(?:@wireseal\/|zod(?:\/|['"]))/.test(content)) {
      throw new Error(`Published declaration ${rel} still references an external @wireseal/* or zod package!`);
    }
  }
  console.log(`Verified ${dtsFiles.length} self-contained .d.ts files in wireseal-verify/dist`);
  process.exit(0);
}

// Clean stale build artifacts so npm pack only ships bundled entrypoints + .d.ts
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

// Ensure dist/cli.js has exactly one #!/usr/bin/env node shebang and executable bit
const cliPath = path.join(distDir, 'cli.js');
let cliContent = readFileSync(cliPath, 'utf8');
const shebang = '#!/usr/bin/env node\n';
cliContent = cliContent.replace(/^(#!\/usr\/bin\/env node\r?\n)+/, '');
writeFileSync(cliPath, `${shebang}${cliContent}`, 'utf8');
chmodSync(cliPath, 0o755);

// Sanity-check that zero external @wireseal/shared imports remain in bundled outputs
for (const file of ['cli.js', 'index.js']) {
  const fullPath = path.join(distDir, file);
  const content = readFileSync(fullPath, 'utf8');
  if (/from\s+["']@wireseal\/shared["']|import\(["']@wireseal\/shared["']\)/.test(content)) {
    throw new Error(`Bundled ${file} still contains an external @wireseal/shared import!`);
  }
  const kb = (statSync(fullPath).size / 1024).toFixed(1);
  console.log(`Built dist/${file} (${kb} KiB)`);
}
