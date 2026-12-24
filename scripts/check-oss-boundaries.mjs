// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

const errors = [];

function rel(p) {
  return path.relative(repoRoot, p).replaceAll('\\', '/');
}

// ---------------------------------------------------------------------------
// 1. Required legal & governance files + exact license parity
// ---------------------------------------------------------------------------
const REQUIRED_FILES = [
  'LICENSE',
  'LICENSE-AGPL-3.0',
  'LICENSE-APACHE-2.0',
  'NOTICE',
  'TRADEMARK.md',
  'CLA.md',
  'SECURITY.md',
  'CONTRIBUTING.md',
  'CODE_OF_CONDUCT.md',
  'packages/shared/LICENSE',
  'packages/shared/NOTICE',
  'packages/verify-cli/LICENSE',
  'packages/verify-cli/NOTICE',
  'packages/sdk/LICENSE',
  'packages/sdk/NOTICE',
  'packages/ai-sdk-provider/LICENSE',
  'packages/ai-sdk-provider/NOTICE',
  'packages/cli/LICENSE',
  'packages/cli/NOTICE',
  'packages/python-sdk/LICENSE',
  'packages/python-sdk/NOTICE',
  'packages/db/LICENSE',
  'apps/gateway/LICENSE',
  'apps/verifier/LICENSE',
  'apps/web/LICENSE',
];

let missingLegal = 0;
for (const file of REQUIRED_FILES) {
  const full = path.join(repoRoot, file);
  if (!existsSync(full)) {
    errors.push(`[legal] Missing required file: ${file}`);
    missingLegal++;
  }
}

if (missingLegal === 0) {
  const canonicalAgpl = readFileSync(path.join(repoRoot, 'LICENSE-AGPL-3.0'), 'utf8');
  const canonicalApache = readFileSync(path.join(repoRoot, 'LICENSE-APACHE-2.0'), 'utf8');

  for (const agplFile of [
    'LICENSE',
    'packages/db/LICENSE',
    'apps/gateway/LICENSE',
    'apps/verifier/LICENSE',
    'apps/web/LICENSE',
  ]) {
    const content = readFileSync(path.join(repoRoot, agplFile), 'utf8');
    if (content !== canonicalAgpl) {
      errors.push(`[legal] ${agplFile} does not match canonical LICENSE-AGPL-3.0`);
    }
  }

  for (const apacheFile of [
    'packages/shared/LICENSE',
    'packages/verify-cli/LICENSE',
    'packages/sdk/LICENSE',
    'packages/ai-sdk-provider/LICENSE',
    'packages/cli/LICENSE',
    'packages/python-sdk/LICENSE',
  ]) {
    const content = readFileSync(path.join(repoRoot, apacheFile), 'utf8');
    if (content !== canonicalApache) {
      errors.push(`[legal] ${apacheFile} does not match canonical LICENSE-APACHE-2.0`);
    }
  }
}

// ---------------------------------------------------------------------------
// 2. SPDX headers in every .ts/.tsx file under packages/*/src and apps/*/src
// ---------------------------------------------------------------------------
const WORKSPACE_SPDX = new Map([
  ['packages/shared', 'Apache-2.0'],
  ['packages/verify-cli', 'Apache-2.0'],
  ['packages/sdk', 'Apache-2.0'],
  ['packages/ai-sdk-provider', 'Apache-2.0'],
  ['packages/cli', 'Apache-2.0'],
  ['packages/db', 'AGPL-3.0-only'],
  ['apps/gateway', 'AGPL-3.0-only'],
  ['apps/verifier', 'AGPL-3.0-only'],
  ['apps/web', 'AGPL-3.0-only'],
]);

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  '.next',
  '.open-next',
  '.turbo',
  '.wrangler',
  '.agents',
  '.backups',
  'coverage',
]);

function walkFiles(dirPath, predicate, out = []) {
  if (!existsSync(dirPath)) return out;
  for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      walkFiles(fullPath, predicate, out);
    } else if (entry.isFile() && predicate(fullPath, entry.name)) {
      out.push(fullPath);
    }
  }
  return out;
}

const spdxMissing = [];
for (const parent of ['packages', 'apps']) {
  const parentDir = path.join(repoRoot, parent);
  if (!existsSync(parentDir)) continue;
  for (const entry of readdirSync(parentDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || SKIP_DIRS.has(entry.name)) continue;
    const wsKey = `${parent}/${entry.name}`;
    const srcDir = path.join(parentDir, entry.name, 'src');
    if (!existsSync(srcDir)) continue;

    const expectedSpdx = WORKSPACE_SPDX.get(wsKey);
    if (!expectedSpdx) {
      errors.push(`[spdx] Unmapped workspace directory with src/: ${wsKey}`);
      continue;
    }

    const tsFiles = walkFiles(srcDir, (_, name) => name.endsWith('.ts') || name.endsWith('.tsx'));
    const expectedPattern = new RegExp(
      `SPDX-License-Identifier:\\s*${expectedSpdx.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\s|$|\\*/)`,
    );

    for (const filePath of tsFiles) {
      const head = readFileSync(filePath, 'utf8').split(/\r?\n/, 5).join('\n');
      if (!expectedPattern.test(head)) {
        spdxMissing.push(`${rel(filePath)} (expected ${expectedSpdx})`);
      }
    }
  }
}

if (spdxMissing.length > 0) {
  errors.push(
    `[spdx] ${spdxMissing.length} source file(s) missing matching SPDX header within first 5 lines (run: node scripts/add-spdx-headers.mjs):\n  - ${spdxMissing.slice(0, 15).join('\n  - ')}${spdxMissing.length > 15 ? `\n  ... and ${spdxMissing.length - 15} more` : ''}`,
  );
}

// ---------------------------------------------------------------------------
// 3. No copyleft contamination: Apache-2.0 packages must not import AGPL/EE
// ---------------------------------------------------------------------------
const APACHE_SRC_DIRS = [
  'packages/shared/src',
  'packages/verify-cli/src',
  'packages/sdk/src',
  'packages/ai-sdk-provider/src',
  'packages/cli/src',
];
const IMPORT_SPECIFIER_RE =
  /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]|(?:import|require)\(\s*['"]([^'"]+)['"]\s*\)/g;
const FORBIDDEN_IMPORT_RE =
  /^(?:@wireseal\/(?:db|gateway|verifier|web)(?:\/|$)|(?:\.\.\/)*apps\/|(?:\.\.\/)*packages\/db\/|(?:\.\.\/)*ee\/)/;

for (const dirRel of APACHE_SRC_DIRS) {
  const tsFiles = walkFiles(
    path.join(repoRoot, dirRel),
    (_, name) => name.endsWith('.ts') || name.endsWith('.tsx'),
  );
  for (const filePath of tsFiles) {
    const raw = readFileSync(filePath, 'utf8');
    // Strip block and line comments so prose examples do not false-positive
    const stripped = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
    for (const match of stripped.matchAll(IMPORT_SPECIFIER_RE)) {
      const specifier = match[1] ?? match[2] ?? '';
      if (FORBIDDEN_IMPORT_RE.test(specifier)) {
        errors.push(
          `[boundary] Copyleft contamination in Apache-2.0 file ${rel(filePath)}: forbidden import "${specifier}"`,
        );
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 4. No leaked staging IDs or personal workers.dev URLs in tracked/non-local files
// ---------------------------------------------------------------------------
const FORBIDDEN_TOKENS = [
  ['1a1d5578', '03ba', '481a', 'b247', 'e7e56a03176e'].join('-'),
  ['6b1c5ed4', 'c1b7441a', '8edff92e', 'f337a667'].join(''),
  ['28eafa49', '5fa54cb7', '99b654f1', '42097710'].join(''),
  ['0x4AAAAAAG5n9I', 'kG78x8dOGy'].join(''),
  ['arshia', 'xbt', '.workers.dev'].join(''),
];

const SKIP_SECRET_FILE_RE =
  /(?:^|\/)(?:\.env(?:\.[^/]+)?|\.dev\.vars|skills-lock\.json|pnpm-lock\.yaml)$|\.local\.jsonc$|\.(?:png|jpe?g|gif|webp|ico|woff2?|ttf|eot|pdf|zip|tgz|gz|wasm)$/i;

const allTextFiles = walkFiles(repoRoot, (fullPath) => {
  const r = rel(fullPath);
  if (SKIP_SECRET_FILE_RE.test(r)) return false;
  return true;
});

for (const filePath of allTextFiles) {
  const buf = readFileSync(filePath);
  if (buf.includes(0)) continue; // skip binary files
  const content = buf.toString('utf8');
  for (const token of FORBIDDEN_TOKENS) {
    if (content.includes(token)) {
      errors.push(`[hygiene] Forbidden staging ID or personal workers.dev URL found in ${rel(filePath)}`);
      break;
    }
  }
}

// ---------------------------------------------------------------------------
// 5. Standalone published CLI packages must have ZERO workspace:* runtime deps
// ---------------------------------------------------------------------------
for (const cliPkgRel of ['packages/verify-cli/package.json', 'packages/cli/package.json']) {
  const cliPkgPath = path.join(repoRoot, cliPkgRel);
  if (!existsSync(cliPkgPath)) {
    errors.push(`[cli-deps] Missing ${cliPkgRel}`);
  } else {
    const pkg = JSON.parse(readFileSync(cliPkgPath, 'utf8'));
    const deps = pkg.dependencies ?? {};
    for (const [depName, depVer] of Object.entries(deps)) {
      if (
        String(depVer).startsWith('workspace:') ||
        depName.startsWith('@wireseal/') ||
        depName === 'wireseal-verify'
      ) {
        errors.push(
          `[cli-deps] Runtime dependency "${depName}": "${depVer}" is forbidden in ${cliPkgRel} (bundle with esbuild instead)`,
        );
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------
if (errors.length > 0) {
  console.error(`OSS boundary check FAILED (${errors.length} issue(s)):\n`);
  for (const err of errors) {
    console.error(`- ${err}`);
  }
  process.exit(1);
}

console.log('OSS boundary check PASSED:');
console.log('  - All root & per-package LICENSE/NOTICE/governance files verified');
console.log('  - All TypeScript source files carry exact matching SPDX headers');
console.log('  - Zero AGPL/EE imports found inside Apache-2.0 packages');
console.log('  - Zero leaked staging IDs or personal workers.dev URLs found in tracked files');
console.log('  - packages/verify-cli has zero workspace:* runtime dependencies');
