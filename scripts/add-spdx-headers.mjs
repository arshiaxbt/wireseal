// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

const LICENSE_RULES = [
  { dir: 'packages/shared/src', spdx: 'Apache-2.0' },
  { dir: 'packages/sdk/src', spdx: 'Apache-2.0' },
  { dir: 'packages/ai-sdk-provider/src', spdx: 'Apache-2.0' },
  { dir: 'packages/cli/src', spdx: 'Apache-2.0' },
  { dir: 'packages/verify-cli/src', spdx: 'Apache-2.0' },
  { dir: 'packages/db/src', spdx: 'AGPL-3.0-only' },
  { dir: 'apps/gateway/src', spdx: 'AGPL-3.0-only' },
  { dir: 'apps/verifier/src', spdx: 'AGPL-3.0-only' },
  { dir: 'apps/web/src', spdx: 'AGPL-3.0-only' },
];

const IGNORE_DIRS = new Set(['node_modules', 'dist', '.next', '.open-next', '.turbo', '.wrangler']);
const DIRECTIVE_OR_SHEBANG_RE = /^(#!\/|['"]use (?:client|server)['"]\s*;?\s*$)/;
const SPDX_LINE_RE = /^\s*(?:\/\/|\/\*)\s*SPDX-License-Identifier:\s*([^\s*]+)/;

function collectTsFiles(dirPath, out = []) {
  if (!existsSync(dirPath)) return out;
  const entries = readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      collectTsFiles(fullPath, out);
    } else if (entry.isFile() && (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx'))) {
      out.push(fullPath);
    }
  }
  return out;
}

function addSpdxToContent(content, expectedSpdx) {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const lines = content.split(/\r?\n/);
  const headerLine = `// SPDX-License-Identifier: ${expectedSpdx}`;
  const headLimit = Math.min(lines.length, 5);

  for (let i = 0; i < headLimit; i++) {
    const match = lines[i].match(SPDX_LINE_RE);
    if (match) {
      if (match[1] === expectedSpdx) {
        return { changed: false, content };
      }
      lines[i] = headerLine;
      return { changed: true, content: lines.join(eol) };
    }
  }

  // Keep shebang (#!/usr/bin/env node) or Next.js directive ('use client' / 'use server') on line 1
  if (lines.length > 0 && DIRECTIVE_OR_SHEBANG_RE.test(lines[0].trim())) {
    lines.splice(1, 0, headerLine);
  } else {
    lines.unshift(headerLine);
  }

  return { changed: true, content: lines.join(eol) };
}

const dryRun = process.argv.includes('--dry-run');
let scanned = 0;
let updated = 0;

for (const rule of LICENSE_RULES) {
  const absDir = path.join(repoRoot, rule.dir);
  const files = collectTsFiles(absDir);
  for (const filePath of files) {
    scanned++;
    const original = readFileSync(filePath, 'utf8');
    const result = addSpdxToContent(original, rule.spdx);
    if (result.changed) {
      updated++;
      const rel = path.relative(repoRoot, filePath);
      if (dryRun) {
        console.log(`[dry-run] would add SPDX (${rule.spdx}): ${rel}`);
      } else {
        writeFileSync(filePath, result.content, 'utf8');
        console.log(`Updated SPDX (${rule.spdx}): ${rel}`);
      }
    }
  }
}

console.log(
  `${dryRun ? '[dry-run] ' : ''}Scanned ${scanned} TypeScript files; ${updated} ${dryRun ? 'would be updated' : 'updated'}.`,
);
